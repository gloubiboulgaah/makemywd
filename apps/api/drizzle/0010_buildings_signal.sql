-- Position d'un réseau : modèle de signal complet et bâtiments (remplace l'ADR-028, voir ADR-029).
--
-- 1. Puissance à 1 m (P0) : au lieu de l'éliminer (ce qui exigeait ≥ 4 observations), on lui donne un
--    a priori gaussien calibré sur les données (Wi-Fi : −42 ± 11 dBm à 1 m, exposant 3). Une seule
--    mesure donne alors une distance probable (un anneau autour du point GPS) ; plusieurs mesures
--    donnent, en plus, le profil le long de la rue (où le signal culmine, à quelle vitesse il décroît).
--    Vraisemblance marginale de P0 pour une position p (résidus r_i = rssi_i + 10·n·log10(d_i)) :
--      log L(p) = −n·Var(r)/(2σ²) − (moy(r) − μ)² / (2·(τ² + σ²/n))
-- 2. A priori de proximité de la trace (un point d'accès capté est rarement à plus de ~100 m).
-- 3. A priori bâtiments : un point d'accès est presque toujours dans un bâtiment. Les emprises
--    viennent de la couche `building` des tuiles OpenFreeMap (z14) déjà utilisées par le fond de carte.
--    Poids = plancher + (1 − plancher)·exp(−(distance au bâtiment / building_m)² / 2).
--    C'est ce qui lève l'ambiguïté gauche/droite d'une rue droite quand un seul côté est bâti.
-- Estimation : grille uniforme (pas de 10 m, rayon max_offset_m) autour du barycentre.
--   · sans bâtiment connu autour : moyenne a posteriori (une rue droite ne s'invente pas de côté) ;
--   · avec bâtiments : mode a posteriori (le bâtiment le plus probable), affiné en moyenne locale sur
--     une grille de 2,5 m. La dispersion `geo_sigma` est mesurée autour de l'estimation sur toute la
--     grille : elle inclut l'ambiguïté de côté.
CREATE TABLE building (
  id bigserial PRIMARY KEY,
  z smallint NOT NULL,
  x integer NOT NULL,
  y integer NOT NULL,
  geom geometry(Geometry, 3857) NOT NULL
);
--> statement-breakpoint
CREATE INDEX building_geom_idx ON building USING gist (geom);
--> statement-breakpoint
CREATE INDEX building_tile_idx ON building (z, x, y);
--> statement-breakpoint
-- Tuiles déjà lues (même vides) : on ne les redemande pas.
CREATE TABLE building_tile (
  z smallint NOT NULL,
  x integer NOT NULL,
  y integer NOT NULL,
  buildings integer NOT NULL DEFAULT 0,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (z, x, y)
);
--> statement-breakpoint
INSERT INTO app_setting (key, value)
VALUES ('trilateration', '{
  "min_obs": 1, "min_obs_other": 4, "exponent": 3, "sigma_db": 6,
  "p0_mean": -42, "p0_sd": 11, "p0_mean_other": -60, "p0_sd_other": 30,
  "prior_m": 40, "max_offset_m": 125, "step_m": 10,
  "building_m": 8, "building_floor": 0.05, "building_reach_m": 25
}')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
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
  k integer := floor(max_off / step)::integer;
  ipass integer;
  n_refined integer;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _rp_base (
    bssid text PRIMARY KEY, net_type text, lat0 double precision, lon0 double precision,
    kx double precision, cphi double precision, x0 double precision, y0 double precision,
    mu double precision, tau double precision, has_bld boolean NOT NULL DEFAULT false
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rp_near (
    bssid text, x double precision, y double precision, rssi double precision
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _rp_cand (
    id bigint GENERATED ALWAYS AS IDENTITY, bssid text, pass smallint,
    dx double precision, dy double precision, ll double precision
  ) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS _refined (
    bssid text PRIMARY KEY, lat double precision, lon double precision, sigma real
  ) ON COMMIT DROP;
  TRUNCATE _rp_base, _rp_near, _rp_cand, _refined;
  CREATE INDEX IF NOT EXISTS _rp_near_bssid ON _rp_near (bssid);
  CREATE INDEX IF NOT EXISTS _rp_cand_pass ON _rp_cand (pass, bssid);
  -- Un recalcul peut rendre un réseau inéligible : on repart du barycentre.
  UPDATE network SET geo_sigma = NULL WHERE bssid = ANY (bssids);

  INSERT INTO _rp_base (bssid, net_type, lat0, lon0, kx, cphi, x0, y0, mu, tau)
  SELECT c.bssid, n.net_type::text, c.lat, c.lon, cos(radians(c.lat)) * 111320, cos(radians(c.lat)),
         ST_X(c.geom), ST_Y(c.geom),
         CASE WHEN n.net_type = 'wifi' THEN p0_mean ELSE p0_mean_o END,
         CASE WHEN n.net_type = 'wifi' THEN p0_sd ELSE p0_sd_o END
  FROM network_cluster c JOIN network n USING (bssid)
  WHERE c.is_best AND c.bssid = ANY (bssids) AND n.net_type IN ('wifi', 'ble', 'bt');

  -- Observations de la meilleure grappe, en mètres locaux relatifs au barycentre.
  INSERT INTO _rp_near
  SELECT b.bssid, (o.lon - b.lon0) * b.kx, (o.lat - b.lat0) * 110574, o.rssi
  FROM _rp_base b
  JOIN network n USING (bssid)
  JOIN observation o ON o.bssid = b.bssid
  WHERE o.rssi IS NOT NULL
    AND power((o.lon - b.lon0) * b.kx, 2) + power((o.lat - b.lat0) * 110574, 2)
        <= power(cluster_eps_m(n.net_type), 2);

  DELETE FROM _rp_base b
  WHERE (SELECT count(*) FROM _rp_near p WHERE p.bssid = b.bssid)
        < CASE WHEN b.net_type = 'wifi' THEN min_obs ELSE min_obs_other END;
  DELETE FROM _rp_near p WHERE NOT EXISTS (SELECT 1 FROM _rp_base b WHERE b.bssid = p.bssid);
  UPDATE _rp_base b SET has_bld = EXISTS (
    SELECT 1 FROM building g
    WHERE ST_DWithin(g.geom, ST_SetSRID(ST_MakePoint(b.x0, b.y0), 3857), max_off / b.cphi)
  );

  -- Grille uniforme (cellules d'aire égale : la moyenne n'est pas biaisée par la grille).
  INSERT INTO _rp_cand (bssid, pass, dx, dy)
  SELECT b.bssid, 0, i * step, j * step
  FROM _rp_base b, generate_series(-k, k) AS i, generate_series(-k, k) AS j
  WHERE (i * i + j * j) * step * step <= max_off * max_off;

  FOR ipass IN 0..1 LOOP
    IF ipass = 1 THEN
      -- Passe fine (2,5 m, ±12,5 m) autour du mode, seulement là où des bâtiments existent.
      INSERT INTO _rp_cand (bssid, pass, dx, dy)
      SELECT m.bssid, 1, m.dx + i * 2.5, m.dy + j * 2.5
      FROM (
        SELECT DISTINCT ON (c.bssid) c.bssid, c.dx, c.dy
        FROM _rp_cand c JOIN _rp_base b USING (bssid)
        WHERE c.pass = 0 AND b.has_bld
        ORDER BY c.bssid, c.ll DESC
      ) m, generate_series(-5, 5) AS i, generate_series(-5, 5) AS j;
    END IF;

    UPDATE _rp_cand c SET ll = s.ll
    FROM (
      SELECT c.id,
             -(sum(rr.r * rr.r) - power(sum(rr.r), 2) / count(*)) / (2 * sigma * sigma)
             - power(sum(rr.r) / count(*) - b.mu, 2) / (2 * (b.tau * b.tau + sigma * sigma / count(*)))
             - 0.5 * power(min(dd.d) / prior_m, 2) AS ll
      FROM _rp_cand c
      JOIN _rp_base b USING (bssid)
      JOIN _rp_near p USING (bssid)
      CROSS JOIN LATERAL (SELECT sqrt(power(p.x - c.dx, 2) + power(p.y - c.dy, 2)) AS d) dd
      CROSS JOIN LATERAL (SELECT p.rssi + 10 * expo * log(greatest(1, dd.d)) AS r) rr
      WHERE c.pass = ipass
      GROUP BY c.id, b.mu, b.tau
    ) s
    WHERE c.id = s.id;

    -- Distance au bâtiment le plus proche (au-delà de building_reach_m : poids plancher).
    UPDATE _rp_cand c
    SET ll = c.ll + ln(bld_floor + (1 - bld_floor)
                       * exp(-0.5 * power(coalesce(bd.dist, bld_reach) / bld_m, 2)))
    FROM (
      SELECT c2.id, (
        SELECT min(ST_Distance(g.geom, pt.p)) * b.cphi
        FROM building g
        WHERE ST_DWithin(g.geom, pt.p, bld_reach / b.cphi)
      ) AS dist
      FROM _rp_cand c2
      JOIN _rp_base b USING (bssid)
      CROSS JOIN LATERAL (
        SELECT ST_SetSRID(ST_MakePoint(b.x0 + c2.dx / b.cphi, b.y0 + c2.dy / b.cphi), 3857) AS p
      ) pt
      WHERE b.has_bld AND c2.pass = ipass
    ) bd
    WHERE c.id = bd.id;
  END LOOP;

  WITH coarse AS (
    SELECT c.bssid, c.dx, c.dy, exp(c.ll - max(c.ll) OVER (PARTITION BY c.bssid)) AS w
    FROM _rp_cand c WHERE c.pass = 0
  ),
  gmean AS (
    SELECT bssid, sum(w * dx) / sum(w) AS dx, sum(w * dy) / sum(w) AS dy FROM coarse GROUP BY bssid
  ),
  fine AS (
    SELECT c.bssid, c.dx, c.dy, exp(c.ll - max(c.ll) OVER (PARTITION BY c.bssid)) AS w
    FROM _rp_cand c WHERE c.pass = 1
  ),
  lmean AS (
    SELECT bssid, sum(w * dx) / sum(w) AS dx, sum(w * dy) / sum(w) AS dy FROM fine GROUP BY bssid
  ),
  est AS (
    SELECT b.bssid, coalesce(l.dx, g.dx) AS dx, coalesce(l.dy, g.dy) AS dy
    FROM _rp_base b JOIN gmean g USING (bssid) LEFT JOIN lmean l USING (bssid)
  ),
  spread AS (
    SELECT c.bssid,
           sqrt(sum(c.w * (power(c.dx - e.dx, 2) + power(c.dy - e.dy, 2))) / sum(c.w)) AS s
    FROM coarse c JOIN est e USING (bssid)
    GROUP BY c.bssid
  )
  INSERT INTO _refined
  SELECT b.bssid, b.lat0 + e.dy / 110574, b.lon0 + e.dx / b.kx, s.s::real
  FROM _rp_base b JOIN est e USING (bssid) JOIN spread s USING (bssid);

  UPDATE network_cluster c
  SET lat = r.lat, lon = r.lon,
      geom = ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857)
  FROM _refined r
  WHERE c.bssid = r.bssid AND c.is_best;
  UPDATE network n
  SET lat = r.lat, lon = r.lon, geo_sigma = r.sigma,
      geom = ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857)
  FROM _refined r
  WHERE n.bssid = r.bssid;
  GET DIAGNOSTICS n_refined = ROW_COUNT;
  UPDATE network SET
    country_code = admin_code(geom, 'country'), region_code = admin_code(geom, 'region'),
    department_code = admin_code(geom, 'department'), commune_code = admin_code(geom, 'commune')
  WHERE bssid IN (SELECT bssid FROM _refined);
  RETURN n_refined;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Réestime l'existant avec le nouveau modèle (les bâtiments viendront avec `pnpm mwd buildings`).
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
