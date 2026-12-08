-- Vérifications du GPS (ADR-032) : deux contrôles simples marquent les points douteux (gps_err, écart
-- estimé en mètres), écartés ensuite de l'estimation par le signal.
-- 1. Saut : un point qui s'écarte de la médiane des positions du fichier sur ±jump_window_s secondes
--    de plus de max(jump_min_m, jump_k × précision) (aller-retour du GPS).
-- 2. Repère : un réseau Wi-Fi bien placé (geo_sigma ≤ anchor_sigma_m, vu sur ≥ 2 sessions) capté fort
--    (≥ anchor_rssi) borne la distance : même avec une puissance à 1 m de anchor_p0_max, à −45 dBm
--    l'appareil est à moins de ~7 m. Si le point GPS en est bien plus loin (au-delà de la portée, de la
--    dispersion du repère et d'une marge), c'est le GPS qui se trompe.
-- Contrôles faits avant le recalcul d'un fichier (repères = réseaux déjà connus d'autres sessions).
-- Fichiers à position fixe : non contrôlés (leurs mesures sont replacées, ADR-031).
ALTER TABLE observation ADD COLUMN gps_err real;
--> statement-breakpoint
UPDATE app_setting SET value = value || '{
  "jump_window_s": 20, "jump_min_m": 40, "jump_k": 3,
  "anchor_rssi": -55, "anchor_sigma_m": 30, "anchor_p0_max": -20, "anchor_margin_m": 25,
  "anchor_window_s": 15
}' WHERE key = 'trilateration';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION check_gps(fid integer) RETURNS integer AS $$
DECLARE
  cfg jsonb := coalesce((SELECT value FROM app_setting WHERE key = 'trilateration'), '{}');
  expo double precision := coalesce((cfg ->> 'exponent')::double precision, 3);
  acc_def double precision := coalesce((cfg ->> 'gps_acc_default')::double precision, 5);
  win interval := make_interval(secs => coalesce((cfg ->> 'jump_window_s')::double precision, 20));
  jump_min double precision := coalesce((cfg ->> 'jump_min_m')::double precision, 40);
  jump_k double precision := coalesce((cfg ->> 'jump_k')::double precision, 3);
  a_rssi integer := coalesce((cfg ->> 'anchor_rssi')::integer, -55);
  a_sigma double precision := coalesce((cfg ->> 'anchor_sigma_m')::double precision, 30);
  a_p0 double precision := coalesce((cfg ->> 'anchor_p0_max')::double precision, -20);
  a_margin double precision := coalesce((cfg ->> 'anchor_margin_m')::double precision, 25);
  a_win interval := make_interval(secs => coalesce((cfg ->> 'anchor_window_s')::double precision, 15));
  n integer;
BEGIN
  UPDATE observation SET gps_err = NULL WHERE file_ids @> ARRAY[fid] AND gps_err IS NOT NULL;
  IF EXISTS (SELECT 1 FROM source_file WHERE id = fid AND fixed_lat IS NOT NULL) THEN
    RETURN 0;
  END IF;

  -- Une position GPS par instant (plusieurs réseaux partagent le même point).
  DROP TABLE IF EXISTS _cg_pos;
  CREATE TEMP TABLE _cg_pos AS
  SELECT seen_at AS t, avg(lat) AS lat, avg(lon) AS lon, avg(coalesce(accuracy, acc_def)) AS acc,
         0::double precision AS err
  FROM observation WHERE file_ids @> ARRAY[fid]
  GROUP BY seen_at;
  CREATE INDEX ON _cg_pos (t);
  ANALYZE _cg_pos;

  -- 1. Sauts : écart à la médiane locale (composante par composante).
  UPDATE _cg_pos p SET err = d.dev
  FROM (
    SELECT p.t, sqrt(power((p.lon - md.lon) * cos(radians(p.lat)) * 111320, 2)
                     + power((p.lat - md.lat) * 110574, 2)) AS dev, p.acc
    FROM _cg_pos p
    CROSS JOIN LATERAL (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY q.lat) AS lat,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY q.lon) AS lon
      FROM _cg_pos q WHERE q.t BETWEEN p.t - win AND p.t + win
    ) md
  ) d
  WHERE p.t = d.t AND d.dev > greatest(jump_min, jump_k * d.acc);

  -- Mesures fortes de réseaux repères pendant ce fichier.
  DROP TABLE IF EXISTS _cg_anc;
  CREATE TEMP TABLE _cg_anc AS
  SELECT s.seen_at AS t, a.lat, a.lon, a.geo_sigma,
         power(10, (a_p0 - s.rssi) / (10 * expo)) AS dmax
  FROM observation s
  JOIN network a ON a.bssid = s.bssid
  WHERE s.file_ids @> ARRAY[fid] AND s.rssi >= a_rssi AND s.net_type = 'wifi'
    AND a.geo_sigma <= a_sigma AND a.session_count >= 2 AND a.lat IS NOT NULL;
  CREATE INDEX ON _cg_anc (t);
  ANALYZE _cg_anc;

  -- 2. Repères captés fort : distance GPS → repère au-delà de ce que permet le signal. L'erreur
  --    retenue est l'écart minimal compatible (distance − portée maximale).
  UPDATE _cg_pos p SET err = greatest(p.err, x.excess)
  FROM (
    SELECT v.t, max(v.dist - v.dmax) AS excess
    FROM (
      SELECT p.t, a.geo_sigma, a.dmax,
             sqrt(power((p.lon - a.lon) * cos(radians(p.lat)) * 111320, 2)
                  + power((p.lat - a.lat) * 110574, 2)) AS dist
      FROM _cg_pos p
      JOIN _cg_anc a ON a.t BETWEEN p.t - a_win AND p.t + a_win
    ) v
    WHERE v.dist > v.dmax + v.geo_sigma + a_margin
    GROUP BY v.t
  ) x
  WHERE p.t = x.t;

  UPDATE observation o SET gps_err = p.err
  FROM _cg_pos p
  WHERE o.file_ids @> ARRAY[fid] AND o.seen_at = p.t AND p.err > 0;
  GET DIAGNOSTICS n = ROW_COUNT;
  DROP TABLE _cg_pos, _cg_anc;
  RETURN n;
END
$$ LANGUAGE plpgsql;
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
  fixed_acc double precision := coalesce((cfg ->> 'fixed_acc_m')::double precision, 10);
  k integer := floor(max_off / step)::integer;
  ipass integer;
  r3857 double precision;
  n_refined integer;
  todo text[];
BEGIN
  kpos := power(10 * expo / ln(10), 2);
  -- Noms propres à cette version : une migration antérieure de la même transaction a pu créer
  -- les tables temporaires de l'ancienne fonction (schéma différent).
  CREATE TEMP TABLE IF NOT EXISTS _rs_m (
    bssid text PRIMARY KEY, gid text, net_type text, lat double precision, lon double precision,
    obs_count integer, mu double precision, tau double precision
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rs_g (
    gid text PRIMARY KEY, net_type text, lat0 double precision, lon0 double precision,
    kx double precision, cphi double precision, x0 double precision, y0 double precision,
    has_bld boolean NOT NULL DEFAULT false
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rs_near (
    gid text, bssid text, x double precision, y double precision,
    rssi double precision, acc double precision
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rs_cand (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, gid text, pass smallint,
    dx double precision, dy double precision, ll double precision,
    pt geometry(Point, 3857)
  ) WITH (fillfactor = 50) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rs_out (
    gid text PRIMARY KEY, lat double precision, lon double precision, sigma real
  ) ON COMMIT DROP;
  TRUNCATE _rs_m, _rs_g, _rs_near, _rs_cand, _rs_out;
  CREATE INDEX IF NOT EXISTS _rs_near_gid ON _rs_near (gid);
  CREATE INDEX IF NOT EXISTS _rs_cand_pass ON _rs_cand (pass, gid);
  CREATE INDEX IF NOT EXISTS _rs_cand_pt ON _rs_cand USING gist (pt);

  -- Réseaux à traiter + radios sœurs (même préfixe) : un groupe est toujours recalculé en entier.
  todo := colocated_bssids(bssids);
  -- Un recalcul peut rendre un réseau inéligible : on repart du barycentre.
  UPDATE network SET geo_sigma = NULL WHERE bssid = ANY (todo);

  INSERT INTO _rs_m (bssid, gid, net_type, lat, lon, obs_count, mu, tau)
  SELECT c.bssid, c.bssid, n.net_type::text, c.lat, c.lon, n.obs_count,
         CASE WHEN n.net_type = 'wifi' THEN p0_mean ELSE p0_mean_o END,
         CASE WHEN n.net_type = 'wifi' THEN p0_sd ELSE p0_sd_o END
  FROM network_cluster c JOIN network n USING (bssid)
  WHERE c.is_best AND c.bssid = ANY (todo) AND n.net_type IN ('wifi', 'ble', 'bt');

  -- Groupes : radios Wi-Fi de même préfixe proches de la radio la plus observée (l'ancre).
  WITH anchor AS (
    SELECT DISTINCT ON (left(bssid, 16)) left(bssid, 16) AS prefix, lat, lon
    FROM _rs_m WHERE net_type = 'wifi' AND length(bssid) = 17
    ORDER BY left(bssid, 16), obs_count DESC, bssid
  )
  UPDATE _rs_m m SET gid = a.prefix
  FROM anchor a
  WHERE m.net_type = 'wifi' AND length(m.bssid) = 17 AND left(m.bssid, 16) = a.prefix
    AND power((m.lon - a.lon) * cos(radians(a.lat)) * 111320, 2)
        + power((m.lat - a.lat) * 110574, 2) <= coloc_m * coloc_m;

  -- Observations de la meilleure grappe de chaque radio (rayon du type autour de son barycentre).
  -- Fichier enregistré immobile à une position connue (ADR-031) : la mesure est replacée à cette
  -- position (précision fixed_acc_m) au lieu du point GPS, qui dérive en intérieur.
  INSERT INTO _rs_near (gid, bssid, x, y, rssi, acc)
  SELECT m.gid, m.bssid, coalesce(fx.lon, o.lon), coalesce(fx.lat, o.lat), o.rssi,
         CASE WHEN fx.lat IS NOT NULL THEN fixed_acc
              ELSE coalesce(o.accuracy, acc_def) * acc_k END
  FROM _rs_m m
  JOIN network n USING (bssid)
  JOIN observation o ON o.bssid = m.bssid
  LEFT JOIN LATERAL (
    SELECT f.fixed_lat AS lat, f.fixed_lon AS lon FROM source_file f
    WHERE f.id = ANY (o.file_ids) AND f.fixed_lat IS NOT NULL
    ORDER BY f.id LIMIT 1
  ) fx ON true
  WHERE o.rssi IS NOT NULL
    -- Point GPS douteux (check_gps) : écarté, sauf si la radio n'a que des points douteux.
    AND (o.gps_err IS NULL OR fx.lat IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM observation o2 WHERE o2.bssid = o.bssid AND o2.gps_err IS NULL))
    AND power((o.lon - m.lon) * cos(radians(m.lat)) * 111320, 2)
        + power((o.lat - m.lat) * 110574, 2) <= power(cluster_eps_m(n.net_type), 2);

  -- Radios inéligibles (trop peu d'observations) : elles gardent leur barycentre.
  DELETE FROM _rs_m m
  WHERE (SELECT count(*) FROM _rs_near p WHERE p.bssid = m.bssid)
        < CASE WHEN m.net_type = 'wifi' THEN min_obs ELSE min_obs_other END;
  DELETE FROM _rs_near p WHERE NOT EXISTS (SELECT 1 FROM _rs_m m WHERE m.bssid = p.bssid);

  -- Origine du groupe : barycentre moyen de ses radios ; observations en mètres relatifs.
  INSERT INTO _rs_g (gid, net_type, lat0, lon0, kx, cphi, x0, y0)
  SELECT g.gid, g.net_type, g.lat0, g.lon0, cos(radians(g.lat0)) * 111320, cos(radians(g.lat0)),
         ST_X(p), ST_Y(p)
  FROM (
    -- Origine de la recherche : barycentre des mesures pondéré par le signal et la précision GPS
    -- (un point GPS douteux, gps_err élevé, ne l'attire plus). x, y sont encore lon, lat ici.
    SELECT p.gid, min(m.net_type) AS net_type,
           sum(w.w * p.y) / sum(w.w) AS lat0, sum(w.w * p.x) / sum(w.w) AS lon0
    FROM _rs_near p
    JOIN _rs_m m ON m.bssid = p.bssid
    CROSS JOIN LATERAL (SELECT power(greatest(1, p.rssi + 100), 2) / power(greatest(p.acc, 5), 2) AS w) w
    GROUP BY p.gid
  ) g
  CROSS JOIN LATERAL ST_Transform(ST_SetSRID(ST_MakePoint(g.lon0, g.lat0), 4326), 3857) AS p;
  UPDATE _rs_near p SET x = (p.x - g.lon0) * g.kx, y = (p.y - g.lat0) * 110574
  FROM _rs_g g WHERE g.gid = p.gid;
  UPDATE _rs_g g SET has_bld = EXISTS (
    SELECT 1 FROM building b
    WHERE ST_DWithin(b.geom, ST_SetSRID(ST_MakePoint(g.x0, g.y0), 3857), max_off / g.cphi)
  );
  ANALYZE _rs_m;
  ANALYZE _rs_g;
  ANALYZE _rs_near;
  r3857 := bld_reach / coalesce((SELECT min(cphi) FROM _rs_g), 1);

  -- Grille uniforme (cellules d'aire égale : la moyenne n'est pas biaisée par la grille).
  INSERT INTO _rs_cand (gid, pass, dx, dy, pt)
  SELECT g.gid, 0, i * step, j * step,
         CASE WHEN g.has_bld THEN
           ST_SetSRID(ST_MakePoint(g.x0 + i * step / g.cphi, g.y0 + j * step / g.cphi), 3857)
         END
  FROM _rs_g g, generate_series(-k, k) AS i, generate_series(-k, k) AS j
  WHERE (i * i + j * j) * step * step <= max_off * max_off;
  ANALYZE _rs_cand;

  FOR ipass IN 0..1 LOOP
    IF ipass = 1 THEN
      -- Passe fine (2,5 m, ±12,5 m) autour du mode, seulement là où des bâtiments existent.
      INSERT INTO _rs_cand (gid, pass, dx, dy, pt)
      SELECT m.gid, 1, m.dx + i * 2.5, m.dy + j * 2.5,
             ST_SetSRID(ST_MakePoint(m.x0 + (m.dx + i * 2.5) / m.cphi,
                                     m.y0 + (m.dy + j * 2.5) / m.cphi), 3857)
      FROM (
        SELECT DISTINCT ON (c.gid) c.gid, c.dx, c.dy, g.x0, g.y0, g.cphi
        FROM _rs_cand c JOIN _rs_g g USING (gid)
        WHERE c.pass = 0 AND g.has_bld
        ORDER BY c.gid, c.ll DESC
      ) m, generate_series(-5, 5) AS i, generate_series(-5, 5) AS j;
      ANALYZE _rs_cand;
    END IF;

    -- Somme, sur les radios du groupe, des vraisemblances (erreur GPS intégrée) ;
    -- a priori de proximité de la trace (observation la plus proche, toutes radios confondues).
    UPDATE _rs_cand c SET ll = s.ll
    FROM (
      SELECT t.id, sum(t.term) - 0.5 * power(min(t.dmin) / prior_m, 2) AS ll
      FROM (
        SELECT c.id, min(dd.d) AS dmin,
               -0.5 * sum(ln(vv.s2))
               - 0.5 * ln(1 + m.tau * m.tau * sum(1 / vv.s2))
               - 0.5 * (sum(rr.r * rr.r / vv.s2) - power(sum(rr.r / vv.s2), 2) / sum(1 / vv.s2))
               - 0.5 * power(sum(rr.r / vv.s2) / sum(1 / vv.s2) - m.mu, 2)
                 / (m.tau * m.tau + 1 / sum(1 / vv.s2)) AS term
        FROM _rs_cand c
        JOIN _rs_near p USING (gid)
        JOIN _rs_m m ON m.bssid = p.bssid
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
    UPDATE _rs_cand c
    SET ll = c.ll + ln(bld_floor + (1 - bld_floor)
                       * exp(-0.5 * power(least(coalesce(bd.dist, bld_reach), bld_reach) / bld_m, 2)))
    FROM (
      SELECT c2.id, d.dist * g.cphi AS dist
      FROM _rs_cand c2
      JOIN _rs_g g USING (gid)
      JOIN (
        SELECT gid, max(ll) AS m FROM _rs_cand WHERE pass = ipass GROUP BY gid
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
    FROM _rs_cand c WHERE c.pass = 0
  ),
  gmean AS (
    SELECT gid, sum(w * dx) / sum(w) AS dx, sum(w * dy) / sum(w) AS dy FROM coarse GROUP BY gid
  ),
  fine AS (
    SELECT c.gid, c.dx, c.dy, exp(c.ll - max(c.ll) OVER (PARTITION BY c.gid)) AS w
    FROM _rs_cand c WHERE c.pass = 1
  ),
  lmean AS (
    SELECT gid, sum(w * dx) / sum(w) AS dx, sum(w * dy) / sum(w) AS dy FROM fine GROUP BY gid
  ),
  est AS (
    SELECT g.gid, coalesce(l.dx, m.dx) AS dx, coalesce(l.dy, m.dy) AS dy
    FROM _rs_g g JOIN gmean m USING (gid) LEFT JOIN lmean l USING (gid)
  ),
  spread AS (
    SELECT c.gid,
           sqrt(sum(c.w * (power(c.dx - e.dx, 2) + power(c.dy - e.dy, 2))) / sum(c.w)) AS s
    FROM coarse c JOIN est e USING (gid)
    GROUP BY c.gid
  )
  -- Dispersion bornée par la meilleure précision de position des mesures : des mesures répétées au
  -- même endroit ne sont pas indépendantes (la vraisemblance les compte comme telles).
  INSERT INTO _rs_out
  SELECT g.gid, g.lat0 + e.dy / 110574, g.lon0 + e.dx / g.kx,
         greatest(s.s, (SELECT min(p.acc) FROM _rs_near p WHERE p.gid = g.gid))::real
  FROM _rs_g g JOIN est e USING (gid) JOIN spread s USING (gid);

  -- Toutes les radios d'un groupe reçoivent la position commune.
  UPDATE network_cluster c
  SET lat = r.lat, lon = r.lon,
      geom = ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857)
  FROM _rs_m m JOIN _rs_out r USING (gid)
  WHERE c.bssid = m.bssid AND c.is_best;
  UPDATE network n
  SET lat = r.lat, lon = r.lon, geo_sigma = r.sigma,
      geom = ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857),
      country_code = admin_code(ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857), 'country'),
      region_code = admin_code(ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857), 'region'),
      department_code = admin_code(ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857), 'department'),
      commune_code = admin_code(ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857), 'commune')
  FROM _rs_m m JOIN _rs_out r USING (gid)
  WHERE n.bssid = m.bssid;
  GET DIAGNOSTICS n_refined = ROW_COUNT;
  RETURN n_refined;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Contrôle des fichiers existants, puis réestimation complète.
DO $$
DECLARE
  f integer;
  last text := '';
  ids text[];
BEGIN
  FOR f IN SELECT id FROM source_file LOOP
    PERFORM check_gps(f);
  END LOOP;
  LOOP
    SELECT array_agg(bssid) INTO ids FROM (
      SELECT bssid FROM network WHERE bssid > last ORDER BY bssid LIMIT 5000
    ) t;
    EXIT WHEN ids IS NULL;
    PERFORM recalc_networks(ids);
    last := ids[array_length(ids, 1)];
  END LOOP;
END $$;
