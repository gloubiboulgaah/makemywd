-- Affinage de position par la force du signal (ADR-026).
-- Le barycentre pondéré reste dans l'enveloppe des points d'observation : un réseau vu depuis une
-- trace GPS se retrouve sur la trace. On cherche donc, autour du barycentre, la position qui rend
-- cohérents les signaux avec un modèle d'affaiblissement log-distance :
--   rssi = P0 − 10·n·log10(distance)  ⇒  rssi + 10·n·log10(d) doit être constant d'une observation à l'autre.
-- P0 (puissance d'émission) est inconnu : on minimise la variance pondérée de cette quantité.
INSERT INTO app_setting (key, value)
VALUES ('trilateration', '{"min_obs": 4, "exponent": 3, "lambda": 3, "min_spread_m": 10, "max_offset_m": 150}');
--> statement-breakpoint
-- Seuls wifi/ble/bt sont affinés (les cellules gardent le barycentre) ; au moins `min_obs` observations
-- dans la meilleure grappe, avec un étalement latéral d'au moins `min_spread_m` (sinon trace rectiligne :
-- le côté est indéterminé, on garde le barycentre). `lambda` pénalise l'écart (dB² pour 50 m) : à score
-- égal, la position reste près de la trace. Renvoie le nombre de réseaux déplacés.
CREATE FUNCTION refine_positions(bssids text[]) RETURNS integer AS $$
DECLARE
  cfg jsonb := coalesce((SELECT value FROM app_setting WHERE key = 'trilateration'), '{}');
  min_obs integer := coalesce((cfg ->> 'min_obs')::integer, 4);
  expo double precision := coalesce((cfg ->> 'exponent')::double precision, 3);
  lam double precision := coalesce((cfg ->> 'lambda')::double precision, 3);
  min_spread double precision := coalesce((cfg ->> 'min_spread_m')::double precision, 10);
  max_off double precision := coalesce((cfg ->> 'max_offset_m')::double precision, 150);
  moved integer;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _refined (bssid text, lat double precision, lon double precision) ON COMMIT DROP;
  TRUNCATE _refined;
  WITH best AS (
    SELECT c.bssid, c.lat AS lat0, c.lon AS lon0, n.net_type,
           cos(radians(c.lat)) * 111320 AS kx
    FROM network_cluster c JOIN network n USING (bssid)
    WHERE c.is_best AND c.bssid = ANY (bssids) AND n.net_type IN ('wifi', 'ble', 'bt')
  ),
  near AS (
    SELECT b.bssid, (o.lon - b.lon0) * b.kx AS x, (o.lat - b.lat0) * 110574 AS y,
           o.rssi::double precision AS rssi, obs_weight(o.rssi) AS w, b.net_type
    FROM best b JOIN observation o ON o.bssid = b.bssid
    WHERE o.rssi IS NOT NULL
      AND ((o.lon - b.lon0) * b.kx) ^ 2 + ((o.lat - b.lat0) * 110574) ^ 2 <= cluster_eps_m(b.net_type) ^ 2
  ),
  stats AS (
    SELECT bssid, count(*) AS n, var_pop(x) AS vx, var_pop(y) AS vy, covar_pop(x, y) AS cxy
    FROM near GROUP BY bssid
  ),
  eligible AS (
    SELECT bssid FROM stats
    WHERE n >= min_obs
      -- plus petite valeur propre de la covariance = variance latérale de la trace
      AND sqrt(greatest(0, (vx + vy) / 2 - sqrt(((vx - vy) / 2) ^ 2 + cxy ^ 2))) >= min_spread
  ),
  cand AS (
    SELECT 0::double precision AS dx, 0::double precision AS dy
    UNION ALL
    SELECT r * cos(k * pi() / 8), r * sin(k * pi() / 8)
    FROM unnest(ARRAY[10, 20, 35, 50, 75, 100, 150]::double precision[]) AS r, generate_series(0, 15) AS k
    WHERE r <= max_off
  ),
  scored AS (
    SELECT p.bssid, c.dx, c.dy,
           sum(p.w * q.r2) / sum(p.w) - (sum(p.w * q.r1) / sum(p.w)) ^ 2 AS var
    FROM near p
    JOIN eligible e USING (bssid)
    CROSS JOIN cand c
    CROSS JOIN LATERAL (
      SELECT p.rssi + 10 * expo * log(greatest(1, sqrt((p.x - c.dx) ^ 2 + (p.y - c.dy) ^ 2))) AS r1,
             (p.rssi + 10 * expo * log(greatest(1, sqrt((p.x - c.dx) ^ 2 + (p.y - c.dy) ^ 2)))) ^ 2 AS r2
    ) q
    GROUP BY p.bssid, c.dx, c.dy
  ),
  pick AS (
    SELECT DISTINCT ON (bssid) bssid, dx, dy
    FROM scored
    ORDER BY bssid, var + lam * (dx ^ 2 + dy ^ 2) / 2500, dx, dy
  )
  INSERT INTO _refined
  SELECT k.bssid,
         b.lat0 + k.dy / 110574,
         b.lon0 + k.dx / b.kx
  FROM pick k JOIN best b USING (bssid)
  WHERE k.dx <> 0 OR k.dy <> 0;

  UPDATE network_cluster c
  SET lat = r.lat, lon = r.lon,
      geom = ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857)
  FROM _refined r
  WHERE c.bssid = r.bssid AND c.is_best;
  UPDATE network n
  SET lat = r.lat, lon = r.lon,
      geom = ST_Transform(ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326), 3857)
  FROM _refined r
  WHERE n.bssid = r.bssid;
  UPDATE network SET
    country_code = admin_code(geom, 'country'), region_code = admin_code(geom, 'region'),
    department_code = admin_code(geom, 'department'), commune_code = admin_code(geom, 'commune')
  WHERE bssid IN (SELECT bssid FROM _refined);
  GET DIAGNOSTICS moved = ROW_COUNT;
  RETURN moved;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- recalc_networks : estimation, puis affinage, puis mise à jour de la grille (positions finales).
CREATE OR REPLACE FUNCTION recalc_networks(bssids text[])
RETURNS TABLE (inserted integer, updated integer, deleted integer) AS $$
DECLARE
  old_gx integer[];
  old_gy integer[];
  new_gx integer[];
  new_gy integer[];
BEGIN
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
