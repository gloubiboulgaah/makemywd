-- Estimation bayésienne de la position d'un réseau à partir du signal (remplace l'ADR-026).
--
-- Constat : le barycentre pondéré reste dans l'enveloppe des points d'observation ; un réseau vu
-- depuis une trace GPS se retrouve donc sur la trace. Le barycentre ne peut pas sortir de la route.
--
-- Principe : pour chaque position candidate autour du barycentre, le modèle d'affaiblissement
--   rssi = P0 − 10·n·log10(distance)
-- prédit les signaux observés (P0, puissance d'émission inconnue, est éliminée par le profil de
-- vraisemblance : on minimise la variance des résidus). On ne garde pas le minimum, qui saute
-- arbitrairement d'un côté de la route dès que le bruit favorise un bord, mais la **moyenne
-- a posteriori** de toutes les positions, pondérée par vraisemblance × prior :
--   · vraisemblance ∝ exp(−n·(V(p) − Vmin) / (2·σ²)) : plus il y a d'observations, plus elle tranche ;
--   · prior ∝ exp(−(distance à l'observation la plus proche / σ_prior)² / 2) : un point d'accès est
--     près d'une route, pas au milieu d'un champ ; il ne pénalise pas la position le long de la trace.
-- Sur une trace rectiligne, les deux côtés sont symétriques : la moyenne reste sur la trace (aucun
-- côté inventé). Sur un virage, un carrefour ou deux passes distinctes, la vraisemblance tranche et
-- la moyenne sort de la route. Avec plus d'observations, la dispersion a posteriori diminue : c'est
-- la précision qui s'améliore. `geo_sigma` stocke cette dispersion (mètres, 1 σ).
INSERT INTO app_setting (key, value)
VALUES ('trilateration',
        '{"min_obs": 4, "exponent": 3, "sigma_db": 6, "prior_m": 30, "max_offset_m": 125}')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
--> statement-breakpoint
-- Dispersion a posteriori de la position (mètres). NULL : position non affinée (barycentre).
ALTER TABLE network ADD COLUMN geo_sigma real;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION refine_positions(bssids text[]) RETURNS integer AS $$
DECLARE
  cfg jsonb := coalesce((SELECT value FROM app_setting WHERE key = 'trilateration'), '{}');
  min_obs integer := coalesce((cfg ->> 'min_obs')::integer, 4);
  expo double precision := coalesce((cfg ->> 'exponent')::double precision, 3);
  sigma double precision := coalesce((cfg ->> 'sigma_db')::double precision, 6);
  prior_m double precision := coalesce((cfg ->> 'prior_m')::double precision, 30);
  max_off double precision := coalesce((cfg ->> 'max_offset_m')::double precision, 125);
  n_refined integer;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _refined (
    bssid text PRIMARY KEY,
    lat double precision,
    lon double precision,
    sigma real
  ) ON COMMIT DROP;
  TRUNCATE _refined;
  -- Un recalcul peut rendre un réseau inéligible (moins d'observations) : on repart du barycentre.
  UPDATE network SET geo_sigma = NULL WHERE bssid = ANY (bssids);

  WITH best AS (
    SELECT c.bssid, c.lat AS lat0, c.lon AS lon0,
           cos(radians(c.lat)) * 111320 AS kx, cluster_eps_m(n.net_type) AS eps
    FROM network_cluster c JOIN network n USING (bssid)
    WHERE c.is_best AND c.bssid = ANY (bssids) AND n.net_type IN ('wifi', 'ble', 'bt')
  ),
  -- Observations de la meilleure grappe (rayon du type autour du barycentre) en mètres locaux,
  -- coordonnées relatives au barycentre.
  near AS (
    SELECT b.bssid, (o.lon - b.lon0) * b.kx AS x, (o.lat - b.lat0) * 110574 AS y,
           o.rssi::double precision AS rssi
    FROM best b JOIN observation o ON o.bssid = b.bssid
    WHERE o.rssi IS NOT NULL
      AND power((o.lon - b.lon0) * b.kx, 2) + power((o.lat - b.lat0) * 110574, 2)
          <= b.eps * b.eps
  ),
  ok AS (SELECT bssid, count(*)::integer AS n FROM near GROUP BY bssid HAVING count(*) >= min_obs),
  -- Grille polaire autour du barycentre : 9 rayons × 24 directions.
  cand AS (
    SELECT 0::double precision AS dx, 0::double precision AS dy
    UNION ALL
    SELECT r * cos(k * 2 * pi() / 24), r * sin(k * 2 * pi() / 24)
    FROM unnest(ARRAY[10, 20, 30, 45, 60, 80, 100, 125]::double precision[]) AS r,
         generate_series(0, 23) AS k
    WHERE r <= max_off
  ),
  scored AS (
    SELECT p.bssid, c.dx, c.dy,
           count(*)::integer AS n,
           sum(q.r) AS s1,
           sum(q.r * q.r) AS s2,
           min(q.d) AS dtrack
    FROM near p
    JOIN ok USING (bssid)
    CROSS JOIN cand c
    CROSS JOIN LATERAL (
      SELECT d, p.rssi + 10 * expo * log(greatest(1, d)) AS r
      FROM (SELECT sqrt(power(p.x - c.dx, 2) + power(p.y - c.dy, 2)) AS d) dd
    ) q
    GROUP BY p.bssid, c.dx, c.dy
  ),
  variance AS (
    SELECT bssid, dx, dy, n, dtrack, s2 / n - power(s1 / n, 2) AS v FROM scored
  ),
  vmin1 AS (SELECT bssid, min(v) AS v0 FROM variance GROUP BY bssid),
  coarse AS (
    SELECT s.*, exp(-(s.n * greatest(0, s.v - m.v0) / (2 * sigma * sigma))
                    - 0.5 * power(s.dtrack / prior_m, 2)) AS wt
    FROM variance s JOIN vmin1 m USING (bssid)
  ),
  m1 AS (
    SELECT bssid, sum(wt * dx) / sum(wt) AS dx, sum(wt * dy) / sum(wt) AS dy
    FROM coarse GROUP BY bssid
  ),
  -- Seconde passe fine (±10 m, pas de 2,5 m) autour de la moyenne grossière.
  fine_cand AS (
    SELECT m.bssid, m.dx + i * 2.5 AS dx, m.dy + j * 2.5 AS dy
    FROM m1 m, generate_series(-4, 4) AS i, generate_series(-4, 4) AS j
  ),
  fine AS (
    SELECT p.bssid, c.dx, c.dy,
           count(*)::integer AS n,
           sum(q.r) AS s1,
           sum(q.r * q.r) AS s2,
           min(q.d) AS dtrack
    FROM near p
    JOIN fine_cand c USING (bssid)
    CROSS JOIN LATERAL (
      SELECT d, p.rssi + 10 * expo * log(greatest(1, d)) AS r
      FROM (SELECT sqrt(power(p.x - c.dx, 2) + power(p.y - c.dy, 2)) AS d) dd
    ) q
    GROUP BY p.bssid, c.dx, c.dy
  ),
  all_v AS (
    SELECT bssid, dx, dy, n, dtrack, s2 / n - power(s1 / n, 2) AS v
    FROM (SELECT * FROM scored UNION ALL SELECT * FROM fine) u
  ),
  vmin AS (SELECT bssid, min(v) AS v0 FROM all_v GROUP BY bssid),
  w AS (
    SELECT s.bssid, s.dx, s.dy,
           exp(-(s.n * greatest(0, s.v - m.v0) / (2 * sigma * sigma))
               - 0.5 * power(s.dtrack / prior_m, 2)) AS wt
    FROM all_v s JOIN vmin m USING (bssid)
  ),
  agg AS (
    SELECT bssid,
           sum(wt * dx) / sum(wt) AS dx,
           sum(wt * dy) / sum(wt) AS dy,
           sum(wt * (dx * dx + dy * dy)) / sum(wt) AS m2
    FROM w
    GROUP BY bssid
  )
  INSERT INTO _refined
  SELECT a.bssid,
         b.lat0 + a.dy / 110574,
         b.lon0 + a.dx / b.kx,
         sqrt(greatest(0, a.m2 - a.dx * a.dx - a.dy * a.dy))::real
  FROM agg a JOIN best b USING (bssid);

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
-- Réestime l'existant : les imports antérieurs n'ont jamais passé par refine_positions.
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
