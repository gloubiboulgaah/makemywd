-- Phase 1 : fichiers importés, observations, rejets, réseaux (agrégat simple, affiné en phase 2).
CREATE TYPE net_type AS ENUM ('wifi', 'ble', 'bt', 'gsm', 'lte', 'wcdma', 'cdma', 'nr');
--> statement-breakpoint
CREATE TABLE source_file (
  id serial PRIMARY KEY,
  filename text NOT NULL,
  sha256 text NOT NULL UNIQUE,
  bytes bigint NOT NULL,
  stored_path text NOT NULL,
  device jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'parsing', 'recalc', 'done', 'error', 'deleting')),
  error text,
  progress real NOT NULL DEFAULT 0,
  rows_total integer NOT NULL DEFAULT 0,
  rows_accepted integer NOT NULL DEFAULT 0,
  rows_rejected integer NOT NULL DEFAULT 0,
  rows_duplicate integer NOT NULL DEFAULT 0,
  rejects_by_reason jsonb NOT NULL DEFAULT '{}',
  new_networks integer NOT NULL DEFAULT 0,
  updated_networks integer NOT NULL DEFAULT 0,
  parse_ms integer,
  recalc_ms integer,
  rows_per_sec real,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);
--> statement-breakpoint
CREATE TABLE observation (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bssid text NOT NULL,
  net_type net_type NOT NULL,
  ssid text,
  auth_mode text,
  security_level smallint CHECK (security_level BETWEEN 0 AND 5),
  seen_at timestamptz NOT NULL,
  channel integer,
  frequency integer,
  rssi smallint NOT NULL,
  lat double precision NOT NULL,
  lon double precision NOT NULL,
  alt real,
  accuracy real,
  geom geometry(Point, 3857)
    GENERATED ALWAYS AS (ST_Transform(ST_SetSRID(ST_MakePoint(lon, lat), 4326), 3857)) STORED,
  -- ADR-008 : une observation présente dans plusieurs fichiers est stockée une fois.
  file_ids integer[] NOT NULL,
  CONSTRAINT observation_dedup UNIQUE (bssid, seen_at, lat, lon)
);
--> statement-breakpoint
CREATE INDEX observation_file_ids_idx ON observation USING gin (file_ids);
--> statement-breakpoint
CREATE INDEX observation_seen_at_brin ON observation USING brin (seen_at);
--> statement-breakpoint
CREATE INDEX observation_geom_idx ON observation USING gist (geom);
--> statement-breakpoint
CREATE TABLE import_reject (
  file_id integer NOT NULL REFERENCES source_file (id) ON DELETE CASCADE,
  line_no integer NOT NULL,
  reason text NOT NULL,
  raw text NOT NULL
);
--> statement-breakpoint
CREATE INDEX import_reject_file_idx ON import_reject (file_id, line_no);
--> statement-breakpoint
CREATE TABLE network (
  bssid text PRIMARY KEY,
  net_type net_type NOT NULL,
  ssid text,
  auth_mode text,
  security_level smallint,
  channel integer,
  frequency integer,
  best_rssi smallint NOT NULL,
  obs_count integer NOT NULL,
  session_count integer NOT NULL,
  day_count integer NOT NULL,
  first_seen timestamptz NOT NULL,
  last_seen timestamptz NOT NULL,
  lat double precision NOT NULL,
  lon double precision NOT NULL,
  geom geometry(Point, 3857) NOT NULL,
  first_file_id integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX network_geom_idx ON network USING gist (geom);
--> statement-breakpoint
CREATE INDEX network_first_seen_idx ON network (first_seen);
--> statement-breakpoint
-- Poids d'une observation (SPEC §3) : dBm négatifs → force positive au carré. Isolé pour pouvoir le changer.
CREATE FUNCTION obs_weight(rssi smallint) RETURNS double precision AS $$
  SELECT power(greatest(1, rssi + 100), 2)::double precision
$$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;
--> statement-breakpoint
-- Recalcul des réseaux touchés. Phase 1 : barycentre pondéré de toutes les observations.
-- Phase 2 remplace le calcul de position par le clustering DBSCAN + meilleure grappe.
-- Renvoie le nombre de réseaux créés, mis à jour et supprimés.
CREATE FUNCTION recalc_networks(bssids text[])
RETURNS TABLE (inserted integer, updated integer, deleted integer) AS $$
DECLARE
  n_ins integer;
  n_upd integer;
  n_del integer;
BEGIN
  DELETE FROM network n
  WHERE n.bssid = ANY (bssids)
    AND NOT EXISTS (SELECT 1 FROM observation o WHERE o.bssid = n.bssid);
  GET DIAGNOSTICS n_del = ROW_COUNT;

  WITH agg AS (
    SELECT
      o.bssid,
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
      count(DISTINCT (o.seen_at AT TIME ZONE 'UTC')::date)::integer AS day_count,
      sum(obs_weight(o.rssi) * o.lat) / sum(obs_weight(o.rssi)) AS lat,
      sum(obs_weight(o.rssi) * o.lon) / sum(obs_weight(o.rssi)) AS lon
    FROM observation o
    WHERE o.bssid = ANY (bssids)
    GROUP BY o.bssid
  ),
  sessions AS (
    SELECT o.bssid, count(DISTINCT f)::integer AS session_count, min(f) AS first_file_id
    FROM observation o, unnest(o.file_ids) AS f
    WHERE o.bssid = ANY (bssids)
    GROUP BY o.bssid
  ),
  upsert AS (
    INSERT INTO network AS n (
      bssid, net_type, ssid, auth_mode, security_level, channel, frequency, best_rssi,
      obs_count, session_count, day_count, first_seen, last_seen, lat, lon, geom, first_file_id, updated_at
    )
    SELECT
      a.bssid, a.net_type, a.ssid, a.auth_mode, a.security_level, a.channel, a.frequency, a.best_rssi,
      a.obs_count, s.session_count, a.day_count, a.first_seen, a.last_seen, a.lat, a.lon,
      ST_Transform(ST_SetSRID(ST_MakePoint(a.lon, a.lat), 4326), 3857), s.first_file_id, now()
    FROM agg a JOIN sessions s USING (bssid)
    ON CONFLICT (bssid) DO UPDATE SET
      net_type = EXCLUDED.net_type, ssid = EXCLUDED.ssid, auth_mode = EXCLUDED.auth_mode,
      security_level = EXCLUDED.security_level, channel = EXCLUDED.channel,
      frequency = EXCLUDED.frequency, best_rssi = EXCLUDED.best_rssi, obs_count = EXCLUDED.obs_count,
      session_count = EXCLUDED.session_count, day_count = EXCLUDED.day_count,
      first_seen = EXCLUDED.first_seen, last_seen = EXCLUDED.last_seen, lat = EXCLUDED.lat,
      lon = EXCLUDED.lon, geom = EXCLUDED.geom, first_file_id = EXCLUDED.first_file_id, updated_at = now()
    RETURNING (xmax = 0) AS is_insert
  )
  SELECT count(*) FILTER (WHERE is_insert), count(*) FILTER (WHERE NOT is_insert)
  INTO n_ins, n_upd FROM upsert;

  RETURN QUERY SELECT n_ins, n_upd, n_del;
END
$$ LANGUAGE plpgsql;
