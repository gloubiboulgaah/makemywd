-- Position (ADR-030) : précision GPS de chaque mesure, et radios d'un même appareil estimées ensemble.
--
-- 1. Précision GPS : la position réelle de la mesure q suit N(g, a²) autour du point GPS g
--    (a = précision déclarée × gps_acc_factor ; les précisions déclarées en intérieur sont optimistes).
--    On intègre cette erreur (approximation gaussienne) : distance effective √(d² + a²) et variance
--      σᵢ² = σ² + (10·n/ln10)² · a² / (d² + 2,44·a²)
--    (loin de l'AP : erreur radiale a/d ; sur l'AP : variance du log d'une loi de Rayleigh).
--    Vraisemblance par radio, P0 marginalisé (wᵢ = 1/σᵢ², W = Σw, r̄ = Σw·r/W) :
--      −½Σ ln σᵢ² − ½ ln(1 + τ²W) − ½Σw(r − r̄)² − ½(r̄ − μ)²/(τ² + 1/W)
--    Un signal fort mesuré avec un GPS imprécis ne peut donc plus imposer la position à lui seul.
-- 2. Radios co-localisées : une box émet sur plusieurs BSSID (2,4 GHz, 5 GHz, invité) qui ne diffèrent
--    que par le dernier chiffre hexadécimal. Les BSSID Wi-Fi de même préfixe (16 premiers caractères)
--    dont les barycentres sont à moins de `colocate_m` forment un groupe : une seule position, la somme
--    des vraisemblances de chaque radio (chacune garde sa propre puissance P0).
UPDATE app_setting
SET value = value || '{"gps_acc_default": 5, "gps_acc_factor": 1.5, "colocate_m": 150}'::jsonb
WHERE key = 'trilateration';
--> statement-breakpoint
-- BSSID donnés + radios Wi-Fi sœurs (même préfixe de 16 caractères) : un groupe se recalcule en entier.
CREATE OR REPLACE FUNCTION colocated_bssids(bssids text[]) RETURNS text[] AS $$
  SELECT ARRAY(
    SELECT b FROM unnest(bssids) AS b
    UNION
    SELECT n.bssid
    FROM unnest(bssids) AS b
    -- Comparaison octet par octet (index text_pattern_ops) : la collation ignore la ponctuation.
    JOIN network n ON n.bssid ~>=~ left(b, 16) AND n.bssid ~<~ (left(b, 16) || '~')
    WHERE n.net_type = 'wifi' AND length(b) = 17
  )
$$ LANGUAGE sql STABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION refine_positions(bssids text[]) RETURNS integer AS $$
DECLARE
  cfg jsonb := coalesce((SELECT value FROM app_setting WHERE key = 'trilateration'), '{}');
  min_obs integer := coalesce((cfg ->> 'min_obs')::integer, 1);
  min_obs_other integer := coalesce((cfg ->> 'min_obs_other')::integer, 4);
  expo double precision := coalesce((cfg ->> 'exponent')::double precision, 3);
  sigma double precision := coalesce((cfg ->> 'sigma_db')::double precision, 6);
  p0_mean double precision := coalesce((cfg ->> 'p0_mean')::double precision, -42);
  p0_sd double precision := coalesce((cfg ->> 'p0_sd')::double precision, 11);
  p0_mean_o double precision := coalesce((cfg ->> 'p0_mean_other')::double precision, -60);
  p0_sd_o double precision := coalesce((cfg ->> 'p0_sd_other')::double precision, 30);
  prior_m double precision := coalesce((cfg ->> 'prior_m')::double precision, 40);
  max_off double precision := coalesce((cfg ->> 'max_offset_m')::double precision, 125);
  step double precision := coalesce((cfg ->> 'step_m')::double precision, 10);
  bld_m double precision := coalesce((cfg ->> 'building_m')::double precision, 8);
  bld_floor double precision := coalesce((cfg ->> 'building_floor')::double precision, 0.05);
  bld_reach double precision := coalesce((cfg ->> 'building_reach_m')::double precision, 25);
  acc_def double precision := coalesce((cfg ->> 'gps_acc_default')::double precision, 5);
  acc_k double precision := coalesce((cfg ->> 'gps_acc_factor')::double precision, 1.5);
  -- (10·n/ln 10)² : variance du signal par unité de variance relative de la distance.
  kpos double precision;
  coloc_m double precision := coalesce((cfg ->> 'colocate_m')::double precision, 150);
  k integer := floor(max_off / step)::integer;
  ipass integer;
  r3857 double precision;
  n_refined integer;
  todo text[];
BEGIN
  kpos := power(10 * expo / ln(10), 2);
  -- Noms propres à cette version : une migration antérieure de la même transaction a pu créer
  -- les tables temporaires de l'ancienne fonction (schéma différent).
  CREATE TEMP TABLE IF NOT EXISTS _rq_m (
    bssid text PRIMARY KEY, gid text, net_type text, lat double precision, lon double precision,
    obs_count integer, mu double precision, tau double precision
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rq_g (
    gid text PRIMARY KEY, net_type text, lat0 double precision, lon0 double precision,
    kx double precision, cphi double precision, x0 double precision, y0 double precision,
    has_bld boolean NOT NULL DEFAULT false
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rq_near (
    gid text, bssid text, x double precision, y double precision,
    rssi double precision, acc double precision
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rq_cand (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, gid text, pass smallint,
    dx double precision, dy double precision, ll double precision,
    pt geometry(Point, 3857)
  ) WITH (fillfactor = 50) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rq_out (
    gid text PRIMARY KEY, lat double precision, lon double precision, sigma real
  ) ON COMMIT DROP;
  TRUNCATE _rq_m, _rq_g, _rq_near, _rq_cand, _rq_out;
  CREATE INDEX IF NOT EXISTS _rq_near_gid ON _rq_near (gid);
  CREATE INDEX IF NOT EXISTS _rq_cand_pass ON _rq_cand (pass, gid);
  CREATE INDEX IF NOT EXISTS _rq_cand_pt ON _rq_cand USING gist (pt);

  -- Réseaux à traiter + radios sœurs (même préfixe) : un groupe est toujours recalculé en entier.
  todo := colocated_bssids(bssids);
  -- Un recalcul peut rendre un réseau inéligible : on repart du barycentre.
  UPDATE network SET geo_sigma = NULL WHERE bssid = ANY (todo);

  INSERT INTO _rq_m (bssid, gid, net_type, lat, lon, obs_count, mu, tau)
  SELECT c.bssid, c.bssid, n.net_type::text, c.lat, c.lon, n.obs_count,
         CASE WHEN n.net_type = 'wifi' THEN p0_mean ELSE p0_mean_o END,
         CASE WHEN n.net_type = 'wifi' THEN p0_sd ELSE p0_sd_o END
  FROM network_cluster c JOIN network n USING (bssid)
  WHERE c.is_best AND c.bssid = ANY (todo) AND n.net_type IN ('wifi', 'ble', 'bt');

  -- Groupes : radios Wi-Fi de même préfixe proches de la radio la plus observée (l'ancre).
  WITH anchor AS (
    SELECT DISTINCT ON (left(bssid, 16)) left(bssid, 16) AS prefix, lat, lon
    FROM _rq_m WHERE net_type = 'wifi' AND length(bssid) = 17
    ORDER BY left(bssid, 16), obs_count DESC, bssid
  )
  UPDATE _rq_m m SET gid = a.prefix
  FROM anchor a
  WHERE m.net_type = 'wifi' AND length(m.bssid) = 17 AND left(m.bssid, 16) = a.prefix
    AND power((m.lon - a.lon) * cos(radians(a.lat)) * 111320, 2)
        + power((m.lat - a.lat) * 110574, 2) <= coloc_m * coloc_m;

  -- Observations de la meilleure grappe de chaque radio (rayon du type autour de son barycentre).
  INSERT INTO _rq_near (gid, bssid, x, y, rssi, acc)
  SELECT m.gid, m.bssid, o.lon, o.lat, o.rssi, coalesce(o.accuracy, acc_def) * acc_k
  FROM _rq_m m
  JOIN network n USING (bssid)
  JOIN observation o ON o.bssid = m.bssid
  WHERE o.rssi IS NOT NULL
    AND power((o.lon - m.lon) * cos(radians(m.lat)) * 111320, 2)
        + power((o.lat - m.lat) * 110574, 2) <= power(cluster_eps_m(n.net_type), 2);

  -- Radios inéligibles (trop peu d'observations) : elles gardent leur barycentre.
  DELETE FROM _rq_m m
  WHERE (SELECT count(*) FROM _rq_near p WHERE p.bssid = m.bssid)
        < CASE WHEN m.net_type = 'wifi' THEN min_obs ELSE min_obs_other END;
  DELETE FROM _rq_near p WHERE NOT EXISTS (SELECT 1 FROM _rq_m m WHERE m.bssid = p.bssid);

  -- Origine du groupe : barycentre moyen de ses radios ; observations en mètres relatifs.
  INSERT INTO _rq_g (gid, net_type, lat0, lon0, kx, cphi, x0, y0)
  SELECT g.gid, g.net_type, g.lat0, g.lon0, cos(radians(g.lat0)) * 111320, cos(radians(g.lat0)),
         ST_X(p), ST_Y(p)
  FROM (
    SELECT gid, min(net_type) AS net_type, avg(lat) AS lat0, avg(lon) AS lon0 FROM _rq_m GROUP BY gid
  ) g
  CROSS JOIN LATERAL ST_Transform(ST_SetSRID(ST_MakePoint(g.lon0, g.lat0), 4326), 3857) AS p;
  UPDATE _rq_near p SET x = (p.x - g.lon0) * g.kx, y = (p.y - g.lat0) * 110574
  FROM _rq_g g WHERE g.gid = p.gid;
  UPDATE _rq_g g SET has_bld = EXISTS (
    SELECT 1 FROM building b
    WHERE ST_DWithin(b.geom, ST_SetSRID(ST_MakePoint(g.x0, g.y0), 3857), max_off / g.cphi)
  );
  ANALYZE _rq_m;
  ANALYZE _rq_g;
  ANALYZE _rq_near;
  r3857 := bld_reach / coalesce((SELECT min(cphi) FROM _rq_g), 1);

  -- Grille uniforme (cellules d'aire égale : la moyenne n'est pas biaisée par la grille).
  INSERT INTO _rq_cand (gid, pass, dx, dy, pt)
  SELECT g.gid, 0, i * step, j * step,
         CASE WHEN g.has_bld THEN
           ST_SetSRID(ST_MakePoint(g.x0 + i * step / g.cphi, g.y0 + j * step / g.cphi), 3857)
         END
  FROM _rq_g g, generate_series(-k, k) AS i, generate_series(-k, k) AS j
  WHERE (i * i + j * j) * step * step <= max_off * max_off;
  ANALYZE _rq_cand;

  FOR ipass IN 0..1 LOOP
    IF ipass = 1 THEN
      -- Passe fine (2,5 m, ±12,5 m) autour du mode, seulement là où des bâtiments existent.
      INSERT INTO _rq_cand (gid, pass, dx, dy, pt)
      SELECT m.gid, 1, m.dx + i * 2.5, m.dy + j * 2.5,
             ST_SetSRID(ST_MakePoint(m.x0 + (m.dx + i * 2.5) / m.cphi,
                                     m.y0 + (m.dy + j * 2.5) / m.cphi), 3857)
      FROM (
        SELECT DISTINCT ON (c.gid) c.gid, c.dx, c.dy, g.x0, g.y0, g.cphi
        FROM _rq_cand c JOIN _rq_g g USING (gid)
        WHERE c.pass = 0 AND g.has_bld
        ORDER BY c.gid, c.ll DESC
      ) m, generate_series(-5, 5) AS i, generate_series(-5, 5) AS j;
      ANALYZE _rq_cand;
    END IF;

    -- Somme, sur les radios du groupe, des vraisemblances (erreur GPS intégrée) ;
    -- a priori de proximité de la trace (observation la plus proche, toutes radios confondues).
    UPDATE _rq_cand c SET ll = s.ll
    FROM (
      SELECT t.id, sum(t.term) - 0.5 * power(min(t.dmin) / prior_m, 2) AS ll
      FROM (
        SELECT c.id, min(dd.d) AS dmin,
               -0.5 * sum(ln(vv.s2))
               - 0.5 * ln(1 + m.tau * m.tau * sum(1 / vv.s2))
               - 0.5 * (sum(rr.r * rr.r / vv.s2) - power(sum(rr.r / vv.s2), 2) / sum(1 / vv.s2))
               - 0.5 * power(sum(rr.r / vv.s2) / sum(1 / vv.s2) - m.mu, 2)
                 / (m.tau * m.tau + 1 / sum(1 / vv.s2)) AS term
        FROM _rq_cand c
        JOIN _rq_near p USING (gid)
        JOIN _rq_m m ON m.bssid = p.bssid
        CROSS JOIN LATERAL (SELECT sqrt(power(p.x - c.dx, 2) + power(p.y - c.dy, 2)) AS d) dd
        CROSS JOIN LATERAL (
          SELECT p.rssi + 10 * expo * log(greatest(1, sqrt(dd.d * dd.d + p.acc * p.acc))) AS r
        ) rr
        CROSS JOIN LATERAL (
          SELECT sigma * sigma + kpos * p.acc * p.acc / (dd.d * dd.d + 2.44 * p.acc * p.acc) AS s2
        ) vv
        WHERE c.pass = ipass
        GROUP BY c.id, p.bssid, m.mu, m.tau
      ) t
      GROUP BY t.id
    ) s
    WHERE c.id = s.id;

    -- Poids « bâtiment » (voir 0011) : recherche latérale GiST, candidats plausibles seulement.
    UPDATE _rq_cand c
    SET ll = c.ll + ln(bld_floor + (1 - bld_floor)
                       * exp(-0.5 * power(least(coalesce(bd.dist, bld_reach), bld_reach) / bld_m, 2)))
    FROM (
      SELECT c2.id, d.dist * g.cphi AS dist
      FROM _rq_cand c2
      JOIN _rq_g g USING (gid)
      JOIN (
        SELECT gid, max(ll) AS m FROM _rq_cand WHERE pass = ipass GROUP BY gid
      ) mx USING (gid)
      LEFT JOIN LATERAL (
        SELECT min(ST_Distance(b.geom, c2.pt)) AS dist
        FROM building b
        WHERE ST_DWithin(b.geom, c2.pt, r3857)
      ) d ON c2.ll >= mx.m - 12
      WHERE c2.pass = ipass AND c2.pt IS NOT NULL
    ) bd
    WHERE c.id = bd.id;
  END LOOP;

  WITH coarse AS (
    SELECT c.gid, c.dx, c.dy, exp(c.ll - max(c.ll) OVER (PARTITION BY c.gid)) AS w
    FROM _rq_cand c WHERE c.pass = 0
  ),
  gmean AS (
    SELECT gid, sum(w * dx) / sum(w) AS dx, sum(w * dy) / sum(w) AS dy FROM coarse GROUP BY gid
  ),
  fine AS (
    SELECT c.gid, c.dx, c.dy, exp(c.ll - max(c.ll) OVER (PARTITION BY c.gid)) AS w
    FROM _rq_cand c WHERE c.pass = 1
  ),
  lmean AS (
    SELECT gid, sum(w * dx) / sum(w) AS dx, sum(w * dy) / sum(w) AS dy FROM fine GROUP BY gid
  ),
  est AS (
    SELECT g.gid, coalesce(l.dx, m.dx) AS dx, coalesce(l.dy, m.dy) AS dy
    FROM _rq_g g JOIN gmean m USING (gid) LEFT JOIN lmean l USING (gid)
  ),
  spread AS (
    SELECT c.gid,
           sqrt(sum(c.w * (power(c.dx - e.dx, 2) + power(c.dy - e.dy, 2))) / sum(c.w)) AS s
    FROM coarse c JOIN est e USING (gid)
    GROUP BY c.gid
  )
  INSERT INTO _rq_out
  SELECT g.gid, g.lat0 + e.dy / 110574, g.lon0 + e.dx / g.kx, s.s::real
  FROM _rq_g g JOIN est e USING (gid) JOIN spread s USING (gid);

  -- Toutes les radios d'un groupe reçoivent la position commune.
  UPDATE network_cluster c
  SET lat = r.lat, lon = r.lon,
      geom = ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857)
  FROM _rq_m m JOIN _rq_out r USING (gid)
  WHERE c.bssid = m.bssid AND c.is_best;
  UPDATE network n
  SET lat = r.lat, lon = r.lon, geo_sigma = r.sigma,
      geom = ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857),
      country_code = admin_code(ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857), 'country'),
      region_code = admin_code(ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857), 'region'),
      department_code = admin_code(ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857), 'department'),
      commune_code = admin_code(ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857), 'commune')
  FROM _rq_m m JOIN _rq_out r USING (gid)
  WHERE n.bssid = m.bssid;
  GET DIAGNOSTICS n_refined = ROW_COUNT;
  RETURN n_refined;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Le recalcul porte aussi sur les radios sœurs (positions et cellules de grille cohérentes).
CREATE OR REPLACE FUNCTION recalc_networks(bssids text[])
RETURNS TABLE (inserted integer, updated integer, deleted integer) AS $$
DECLARE
  old_gx integer[];
  old_gy integer[];
  new_gx integer[];
  new_gy integer[];
BEGIN
  bssids := colocated_bssids(bssids);
  SELECT array_agg(gx), array_agg(gy) INTO old_gx, old_gy FROM network WHERE bssid = ANY (bssids);
  RETURN QUERY SELECT * FROM estimate_networks(bssids);
  PERFORM refine_positions(bssids);
  UPDATE network SET is_commercial = is_commercial_ssid(ssid)
  WHERE bssid = ANY (bssids) AND is_commercial IS DISTINCT FROM is_commercial_ssid(ssid);
  SELECT array_agg(gx), array_agg(gy) INTO new_gx, new_gy FROM network WHERE bssid = ANY (bssids);
  PERFORM refresh_grid_cells(coalesce(old_gx, '{}') || coalesce(new_gx, '{}'),
                             coalesce(old_gy, '{}') || coalesce(new_gy, '{}'));
  PERFORM bump_data_version();
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Réestime l'existant avec le nouveau modèle.
DO $$
DECLARE
  last text := '';
  ids text[];
BEGIN
  LOOP
    SELECT array_agg(bssid) INTO ids FROM (
      SELECT bssid FROM network WHERE bssid > last ORDER BY bssid LIMIT 5000
    ) t;
    EXIT WHEN ids IS NULL;
    PERFORM recalc_networks(ids);
    last := ids[array_length(ids, 1)];
  END LOOP;
END $$;
