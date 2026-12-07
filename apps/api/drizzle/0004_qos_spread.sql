-- ADR-019 : la couverture angulaire autour du barycentre ne détecte pas un réseau vu d'un seul côté
-- (le barycentre est toujours au milieu des observations). Remplacée par l'étalement 2D.
ALTER TABLE network RENAME COLUMN coverage_deg TO spread;
--> statement-breakpoint
DROP FUNCTION network_qos(integer, integer, integer, double precision);
--> statement-breakpoint
-- Score QoS 0–7 (SPEC §3, ADR-019), calculé sur la meilleure grappe :
--   observations   : 1 → 0, 2–4 → 1, ≥ 5 → 2
--   sessions       : 1 → 0, 2 → 1, ≥ 3 → 2   (session = fichier importé, ADR-011)
--   jours distincts: 1 → 0, ≥ 2 → 1
--   étalement 2D √(λmin/λmax) : < 0,25 → 0 (ligne, arc : vu d'un seul côté), 0,25–0,5 → 1, ≥ 0,5 → 2
CREATE FUNCTION network_qos(obs integer, sessions integer, days integer, spread double precision)
RETURNS smallint AS $$
  SELECT least(7,
      CASE WHEN obs >= 5 THEN 2 WHEN obs >= 2 THEN 1 ELSE 0 END
    + CASE WHEN sessions >= 3 THEN 2 WHEN sessions = 2 THEN 1 ELSE 0 END
    + CASE WHEN days >= 2 THEN 1 ELSE 0 END
    + CASE WHEN spread >= 0.5 THEN 2 WHEN spread >= 0.25 THEN 1 ELSE 0 END)::smallint
$$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;
--> statement-breakpoint
-- Recalcul des réseaux touchés (incrémental : seuls les bssid passés sont recalculés).
-- 1. DBSCAN par réseau en Web Mercator, rayon corrigé de la dilatation (eps / cos(lat)).
-- 2. Barycentre pondéré par grappe (obs_weight). 3. Meilleure grappe : poids max, puis la plus récente.
-- 4. « Déplacé » : au moins deux grappes dont les périodes d'observation sont disjointes.
-- 5. QoS sur la meilleure grappe (network_qos), étalement 2D des observations (ADR-019).
CREATE OR REPLACE FUNCTION recalc_networks(bssids text[])
RETURNS TABLE (inserted integer, updated integer, deleted integer) AS $$
DECLARE
  n_ins integer;
  n_upd integer;
  n_del integer;
BEGIN
  DELETE FROM network_cluster WHERE bssid = ANY (bssids);
  DELETE FROM network n
  WHERE n.bssid = ANY (bssids)
    AND NOT EXISTS (SELECT 1 FROM observation o WHERE o.bssid = n.bssid);
  GET DIAGNOSTICS n_del = ROW_COUNT;

  WITH params AS (
    SELECT o.bssid,
           cluster_eps_m((array_agg(o.net_type ORDER BY o.seen_at DESC))[1])
             / cos(radians(avg(o.lat))) AS eps
    FROM observation o
    WHERE o.bssid = ANY (bssids)
    GROUP BY o.bssid
  ),
  obs AS (
    SELECT o.*, obs_weight(o.rssi) AS w,
           ST_ClusterDBSCAN(o.geom, p.eps, 1) OVER (PARTITION BY o.bssid) AS cid
    FROM observation o
    JOIN params p USING (bssid)
  ),
  clusters AS (
    SELECT bssid, cid,
           sum(w * lat) / sum(w) AS lat,
           sum(w * lon) / sum(w) AS lon,
           sum(w) AS weight_sum,
           count(*)::integer AS obs_count,
           min(seen_at) AS first_seen,
           max(seen_at) AS last_seen,
           count(DISTINCT (seen_at AT TIME ZONE 'UTC')::date)::integer AS day_count
    FROM obs
    GROUP BY bssid, cid
  ),
  ranked AS (
    SELECT c.*,
           row_number() OVER (PARTITION BY bssid ORDER BY weight_sum DESC, last_seen DESC, cid) = 1 AS is_best,
           row_number() OVER (PARTITION BY bssid ORDER BY first_seen, cid)::integer AS cluster_no,
           ST_Transform(ST_SetSRID(ST_MakePoint(lon, lat), 4326), 3857) AS geom
    FROM clusters c
  ),
  best AS (SELECT * FROM ranked WHERE is_best),
  best_obs AS (
    SELECT o.*, b.lat AS center_lat
    FROM obs o JOIN best b ON b.bssid = o.bssid AND b.cid = o.cid
  ),
  best_sessions AS (
    SELECT bo.bssid, count(DISTINCT f)::integer AS n
    FROM best_obs bo, unnest(bo.file_ids) AS f
    GROUP BY bo.bssid
  ),
  -- Étalement 2D de la meilleure grappe : valeurs propres de la covariance des positions (mètres).
  -- ratio = √(λmin/λmax) : ≈ 0 pour une ligne ou un arc (vu d'un seul côté), ≈ 1 quand le réseau est entouré.
  -- Nul si l'écart-type sur l'axe principal est < 5 m (stationnement + bruit GPS) ou moins de 3 points.
  moments AS (
    SELECT bssid, count(*) AS n,
           var_pop(ST_X(geom) * cos(radians(center_lat))) AS sxx,
           var_pop(ST_Y(geom) * cos(radians(center_lat))) AS syy,
           covar_pop(ST_X(geom) * cos(radians(center_lat)), ST_Y(geom) * cos(radians(center_lat))) AS sxy
    FROM best_obs
    GROUP BY bssid
  ),
  eigen AS (
    SELECT bssid, n,
           (sxx + syy) / 2 + sqrt(greatest(power((sxx - syy) / 2, 2) + sxy * sxy, 0)) AS l1,
           (sxx + syy) / 2 - sqrt(greatest(power((sxx - syy) / 2, 2) + sxy * sxy, 0)) AS l2
    FROM moments
  ),
  coverage AS (
    SELECT bssid,
           CASE WHEN n < 3 OR l1 < 25 THEN 0 ELSE sqrt(greatest(l2, 0) / l1) END AS spread
    FROM eigen
  ),
  shape AS (
    SELECT bssid, count(*)::integer AS cluster_count,
           count(*) > 1 AND max(first_seen) > min(last_seen) AS moved
    FROM ranked
    GROUP BY bssid
  ),
  agg AS (
    SELECT o.bssid,
      (array_agg(o.net_type ORDER BY o.seen_at DESC))[1] AS net_type,
      (array_agg(o.ssid ORDER BY o.seen_at DESC) FILTER (WHERE o.ssid IS NOT NULL))[1] AS ssid,
      (array_agg(o.auth_mode ORDER BY o.seen_at DESC) FILTER (WHERE o.auth_mode IS NOT NULL))[1] AS auth_mode,
      (array_agg(o.security_level ORDER BY o.seen_at DESC) FILTER (WHERE o.security_level IS NOT NULL))[1] AS security_level,
      (array_agg(o.channel ORDER BY o.seen_at DESC) FILTER (WHERE o.channel IS NOT NULL))[1] AS channel,
      (array_agg(o.frequency ORDER BY o.seen_at DESC) FILTER (WHERE o.frequency IS NOT NULL))[1] AS frequency,
      max(o.rssi) AS best_rssi,
      count(*)::integer AS obs_count,
      min(o.seen_at) AS first_seen,
      max(o.seen_at) AS last_seen,
      count(DISTINCT (o.seen_at AT TIME ZONE 'UTC')::date)::integer AS day_count
    FROM obs o
    GROUP BY o.bssid
  ),
  sessions AS (
    SELECT o.bssid, count(DISTINCT f)::integer AS session_count, min(f) AS first_file_id
    FROM obs o, unnest(o.file_ids) AS f
    GROUP BY o.bssid
  ),
  ins_clusters AS (
    INSERT INTO network_cluster (bssid, cluster_no, lat, lon, geom, weight_sum, obs_count,
                                 first_seen, last_seen, is_best)
    SELECT bssid, cluster_no, lat, lon, geom, weight_sum, obs_count, first_seen, last_seen, is_best
    FROM ranked
  ),
  upsert AS (
    INSERT INTO network AS n (
      bssid, net_type, ssid, auth_mode, security_level, channel, frequency, best_rssi,
      obs_count, session_count, day_count, first_seen, last_seen, lat, lon, geom, first_file_id,
      qos, cluster_count, moved, best_obs_count, spread, mac_kind, oui_vendor,
      country_code, region_code, department_code, commune_code, updated_at
    )
    SELECT
      a.bssid, a.net_type, a.ssid, a.auth_mode, a.security_level, a.channel, a.frequency, a.best_rssi,
      a.obs_count, s.session_count, a.day_count, a.first_seen, a.last_seen, b.lat, b.lon, b.geom,
      s.first_file_id,
      network_qos(b.obs_count, bs.n, b.day_count, coalesce(cv.spread, 0)),
      sh.cluster_count, sh.moved, b.obs_count, coalesce(cv.spread, 0),
      mac_kind(a.bssid, a.net_type), oui_vendor(a.bssid, a.net_type),
      admin_code(b.geom, 'country'), admin_code(b.geom, 'region'),
      admin_code(b.geom, 'department'), admin_code(b.geom, 'commune'),
      now()
    FROM agg a
    JOIN sessions s USING (bssid)
    JOIN best b USING (bssid)
    JOIN best_sessions bs USING (bssid)
    JOIN shape sh USING (bssid)
    LEFT JOIN coverage cv USING (bssid)
    ON CONFLICT (bssid) DO UPDATE SET
      net_type = EXCLUDED.net_type, ssid = EXCLUDED.ssid, auth_mode = EXCLUDED.auth_mode,
      security_level = EXCLUDED.security_level, channel = EXCLUDED.channel,
      frequency = EXCLUDED.frequency, best_rssi = EXCLUDED.best_rssi, obs_count = EXCLUDED.obs_count,
      session_count = EXCLUDED.session_count, day_count = EXCLUDED.day_count,
      first_seen = EXCLUDED.first_seen, last_seen = EXCLUDED.last_seen, lat = EXCLUDED.lat,
      lon = EXCLUDED.lon, geom = EXCLUDED.geom, first_file_id = EXCLUDED.first_file_id,
      qos = EXCLUDED.qos, cluster_count = EXCLUDED.cluster_count, moved = EXCLUDED.moved,
      best_obs_count = EXCLUDED.best_obs_count, spread = EXCLUDED.spread,
      mac_kind = EXCLUDED.mac_kind, oui_vendor = EXCLUDED.oui_vendor,
      country_code = EXCLUDED.country_code, region_code = EXCLUDED.region_code,
      department_code = EXCLUDED.department_code, commune_code = EXCLUDED.commune_code,
      updated_at = now()
    RETURNING (xmax = 0) AS is_insert
  )
  SELECT count(*) FILTER (WHERE is_insert), count(*) FILTER (WHERE NOT is_insert)
  INTO n_ins, n_upd FROM upsert;

  RETURN QUERY SELECT n_ins, n_upd, n_del;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
SELECT recalc_networks(array_agg(DISTINCT bssid)) FROM observation;
