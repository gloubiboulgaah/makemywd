-- Phase 2 : grappes par réseau (DBSCAN), barycentre pondéré, meilleure grappe, QoS, OUI, limites admin.

CREATE TABLE app_setting (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);
--> statement-breakpoint
-- Rayon de regroupement en mètres par type de réseau (SPEC §3), modifiable sans migration.
INSERT INTO app_setting (key, value)
VALUES ('cluster_eps_m', '{"wifi": 300, "ble": 100, "bt": 100, "cell": 2000}');
--> statement-breakpoint
CREATE FUNCTION cluster_eps_m(t net_type) RETURNS double precision AS $$
  SELECT coalesce(
    (SELECT (value ->> CASE WHEN t IN ('gsm', 'lte', 'wcdma', 'cdma', 'nr') THEN 'cell' ELSE t::text END)::double precision
     FROM app_setting WHERE key = 'cluster_eps_m'),
    CASE WHEN t IN ('ble', 'bt') THEN 100 WHEN t = 'wifi' THEN 300 ELSE 2000 END)
$$ LANGUAGE sql STABLE PARALLEL SAFE;
--> statement-breakpoint
CREATE TABLE network_cluster (
  bssid text NOT NULL,
  cluster_no integer NOT NULL,
  lat double precision NOT NULL,
  lon double precision NOT NULL,
  geom geometry(Point, 3857) NOT NULL,
  weight_sum double precision NOT NULL,
  obs_count integer NOT NULL,
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  is_best boolean NOT NULL,
  PRIMARY KEY (bssid, cluster_no)
);
--> statement-breakpoint
CREATE TABLE oui (
  prefix text PRIMARY KEY, -- hexadécimal majuscule sans séparateur : 6 (MA-L), 7 (MA-M) ou 9 (MA-S) caractères
  registry text NOT NULL,
  vendor text NOT NULL
);
--> statement-breakpoint
CREATE TABLE admin_area (
  id serial PRIMARY KEY,
  level text NOT NULL CHECK (level IN ('country', 'region', 'department', 'commune')),
  code text NOT NULL,
  name text NOT NULL,
  geom geometry(MultiPolygon, 3857) NOT NULL,
  UNIQUE (level, code)
);
--> statement-breakpoint
CREATE INDEX admin_area_geom_idx ON admin_area USING gist (geom);
--> statement-breakpoint
CREATE INDEX admin_area_level_idx ON admin_area (level);
--> statement-breakpoint
ALTER TABLE network
  ADD COLUMN qos smallint NOT NULL DEFAULT 0 CHECK (qos BETWEEN 0 AND 7),
  ADD COLUMN cluster_count integer NOT NULL DEFAULT 1,
  ADD COLUMN moved boolean NOT NULL DEFAULT false,
  ADD COLUMN best_obs_count integer NOT NULL DEFAULT 0,
  ADD COLUMN coverage_deg real NOT NULL DEFAULT 0,
  ADD COLUMN mac_kind text CHECK (mac_kind IN ('universal', 'local')),
  ADD COLUMN oui_vendor text,
  ADD COLUMN country_code text,
  ADD COLUMN region_code text,
  ADD COLUMN department_code text,
  ADD COLUMN commune_code text;
--> statement-breakpoint
CREATE INDEX network_net_type_idx ON network (net_type);
--> statement-breakpoint
CREATE INDEX network_bssid_pattern_idx ON network (bssid text_pattern_ops);
--> statement-breakpoint
CREATE INDEX network_ssid_trgm_idx ON network USING gin (ssid gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX observation_bssid_idx ON observation (bssid);
--> statement-breakpoint
-- Adresse MAC administrée localement (bit 0x02 du premier octet) : souvent randomisée.
CREATE FUNCTION mac_kind(bssid text, t net_type) RETURNS text AS $$
  SELECT CASE
    WHEN t IN ('gsm', 'lte', 'wcdma', 'cdma', 'nr') OR bssid !~* '^[0-9a-f]{2}[:-]' THEN NULL
    WHEN (('x' || substr(bssid, 1, 2))::bit(8)::int & 2) = 2 THEN 'local'
    ELSE 'universal'
  END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Constructeur : préfixe IEEE le plus long (MA-S 9, MA-M 7, MA-L 6 caractères hexa).
CREATE FUNCTION oui_vendor(bssid text, t net_type) RETURNS text AS $$
  SELECT o.vendor
  FROM oui o
  WHERE t NOT IN ('gsm', 'lte', 'wcdma', 'cdma', 'nr')
    AND o.prefix IN (
      substr(upper(regexp_replace(bssid, '[^0-9A-Fa-f]', '', 'g')), 1, 9),
      substr(upper(regexp_replace(bssid, '[^0-9A-Fa-f]', '', 'g')), 1, 7),
      substr(upper(regexp_replace(bssid, '[^0-9A-Fa-f]', '', 'g')), 1, 6))
  ORDER BY length(o.prefix) DESC
  LIMIT 1
$$ LANGUAGE sql STABLE PARALLEL SAFE;
--> statement-breakpoint
-- Score QoS 0–7 (SPEC §3, ADR-019), calculé sur la meilleure grappe :
--   observations   : 1 → 0, 2–4 → 1, ≥ 5 → 2
--   sessions       : 1 → 0, 2 → 1, ≥ 3 → 2   (session = fichier importé, ADR-011)
--   jours distincts: 1 → 0, ≥ 2 → 1
--   couverture angulaire autour du barycentre : < 90° → 0, 90–180° → 1, ≥ 180° → 2
CREATE FUNCTION network_qos(obs integer, sessions integer, days integer, coverage_deg double precision)
RETURNS smallint AS $$
  SELECT least(7,
      CASE WHEN obs >= 5 THEN 2 WHEN obs >= 2 THEN 1 ELSE 0 END
    + CASE WHEN sessions >= 3 THEN 2 WHEN sessions = 2 THEN 1 ELSE 0 END
    + CASE WHEN days >= 2 THEN 1 ELSE 0 END
    + CASE WHEN coverage_deg >= 180 THEN 2 WHEN coverage_deg >= 90 THEN 1 ELSE 0 END)::smallint
$$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;
--> statement-breakpoint
-- Codes administratifs d'un point (niveau le plus fin disponible par niveau).
CREATE FUNCTION admin_code(g geometry, lvl text) RETURNS text AS $$
  SELECT a.code FROM admin_area a WHERE a.level = lvl AND ST_Intersects(a.geom, g) LIMIT 1
$$ LANGUAGE sql STABLE PARALLEL SAFE;
--> statement-breakpoint
DROP FUNCTION recalc_networks(text[]);
--> statement-breakpoint
-- Recalcul des réseaux touchés (incrémental : seuls les bssid passés sont recalculés).
-- 1. DBSCAN par réseau en Web Mercator, rayon corrigé de la dilatation (eps / cos(lat)).
-- 2. Barycentre pondéré par grappe (obs_weight). 3. Meilleure grappe : poids max, puis la plus récente.
-- 4. « Déplacé » : au moins deux grappes dont les périodes d'observation sont disjointes.
-- 5. QoS sur la meilleure grappe (network_qos).
CREATE FUNCTION recalc_networks(bssids text[])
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
    SELECT o.*, b.geom AS center, b.lat AS center_lat
    FROM obs o JOIN best b ON b.bssid = o.bssid AND b.cid = o.cid
  ),
  best_sessions AS (
    SELECT bo.bssid, count(DISTINCT f)::integer AS n
    FROM best_obs bo, unnest(bo.file_ids) AS f
    GROUP BY bo.bssid
  ),
  -- Azimut de chaque observation (à plus de 5 m) vu du barycentre ; couverture = 360° − plus grand écart.
  az AS (
    SELECT bssid, ST_Azimuth(center, geom) AS a
    FROM best_obs
    WHERE ST_Distance(center, geom) * cos(radians(center_lat)) > 5
  ),
  gaps AS (
    SELECT bssid, a, a - lag(a) OVER (PARTITION BY bssid ORDER BY a) AS gap FROM az
  ),
  coverage AS (
    SELECT bssid,
           degrees(2 * pi() - greatest(coalesce(max(gap), 0), min(a) + 2 * pi() - max(a))) AS deg
    FROM gaps
    GROUP BY bssid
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
      qos, cluster_count, moved, best_obs_count, coverage_deg, mac_kind, oui_vendor,
      country_code, region_code, department_code, commune_code, updated_at
    )
    SELECT
      a.bssid, a.net_type, a.ssid, a.auth_mode, a.security_level, a.channel, a.frequency, a.best_rssi,
      a.obs_count, s.session_count, a.day_count, a.first_seen, a.last_seen, b.lat, b.lon, b.geom,
      s.first_file_id,
      network_qos(b.obs_count, bs.n, b.day_count, coalesce(cv.deg, 0)),
      sh.cluster_count, sh.moved, b.obs_count, coalesce(cv.deg, 0),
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
      best_obs_count = EXCLUDED.best_obs_count, coverage_deg = EXCLUDED.coverage_deg,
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
-- Ré-applique OUI et limites administratives à tous les réseaux (après data:oui / data:admin).
CREATE FUNCTION refresh_network_lookups() RETURNS integer AS $$
DECLARE n integer;
BEGIN
  UPDATE network SET
    mac_kind = mac_kind(bssid, net_type),
    oui_vendor = oui_vendor(bssid, net_type),
    country_code = admin_code(geom, 'country'),
    region_code = admin_code(geom, 'region'),
    department_code = admin_code(geom, 'department'),
    commune_code = admin_code(geom, 'commune');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Recalcul complet (changement de rayon ou de poids) : tous les réseaux existants.
SELECT recalc_networks(array_agg(DISTINCT bssid)) FROM observation;
