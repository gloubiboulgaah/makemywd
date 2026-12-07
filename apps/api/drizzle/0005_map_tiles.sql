-- Phase 3 : grille pré-agrégée, filtres de carte et tuiles vectorielles (ADR-021).
-- 128 cellules par côté de tuile. Pyramide pré-agrégée aux zooms 7, 10 et 13 (≈ 2,4 km, 306 m, 38 m) :
-- une cellule au zoom z regroupe 2^(L − z) × 2^(L − z) cellules du niveau L ≥ z le plus proche, donc les
-- carrés restent alignés sur les pixels de tuile.

-- Hotspots commerciaux connus (« Possible Commercial Net ») : expressions régulières, insensibles à la casse.
INSERT INTO app_setting (key, value) VALUES
  ('commercial_ssid_patterns', '["^freewifi", "^sfr[ _-]?wifi", "^_?sncf", "^bouygues[ _]telecom[ _-]wifi", "^orange[ _-]?wifi", "(^|[ _-])fon$", "^fon[ _-]", "^wifi[ _-]?gratuit", "^mcdonald", "^starbucks", "^ratp", "^hotspot", "^wifirst", "^ibis", "^accor"]'),
  ('individual_zoom', '16')
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION is_commercial_ssid(s text) RETURNS boolean AS $$
  SELECT s IS NOT NULL AND EXISTS (
    SELECT 1 FROM app_setting a, json_array_elements_text(a.value::json) p
    WHERE a.key = 'commercial_ssid_patterns' AND s ~* p)
$$ LANGUAGE sql STABLE PARALLEL SAFE;
--> statement-breakpoint
-- Canal codé par bande : les canaux 6 GHz recoupent les numéros 2,4/5 GHz, ils deviennent 1000 + canal.
CREATE FUNCTION channel_code(ch integer, freq integer) RETURNS integer AS $$
  SELECT CASE WHEN freq >= 5925 AND freq < 7200 THEN 1000 + ch ELSE ch END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
CREATE FUNCTION net_group(t net_type) RETURNS text AS $$
  SELECT CASE WHEN t = 'wifi' THEN 'wifi' WHEN t IN ('ble', 'bt') THEN 'ble' ELSE 'cell' END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
ALTER TABLE network
  ADD COLUMN is_commercial boolean NOT NULL DEFAULT false,
  ADD COLUMN gx integer GENERATED ALWAYS AS (floor((ST_X(geom) + 20037508.342789244) / 38.21851414258813)::integer) STORED,
  ADD COLUMN gy integer GENERATED ALWAYS AS (floor((ST_Y(geom) + 20037508.342789244) / 38.21851414258813)::integer) STORED;
--> statement-breakpoint
CREATE INDEX network_grid_idx ON network (gx, gy);
--> statement-breakpoint
CREATE TABLE grid_cell (
  z smallint NOT NULL,
  cx integer NOT NULL,
  cy integer NOT NULL,
  grp text NOT NULL, -- wifi | ble | cell (net_group)
  n integer NOT NULL,
  qos_sum integer NOT NULL,
  ch integer, -- canal dominant
  smin smallint,
  ssum integer NOT NULL,
  sn integer NOT NULL,
  PRIMARY KEY (z, cx, cy, grp)
);
--> statement-breakpoint
-- Agrégats d'un niveau de la pyramide pour les cellules données (coordonnées de ce niveau).
CREATE FUNCTION grid_level_rows(lvl integer, cxs integer[], cys integer[])
RETURNS SETOF grid_cell AS $$
  SELECT lvl::smallint, c.cx, c.cy, net_group(n.net_type), count(*)::integer, sum(n.qos)::integer,
         mode() WITHIN GROUP (ORDER BY channel_code(n.channel, n.frequency)) FILTER (WHERE n.channel IS NOT NULL),
         min(n.security_level), coalesce(sum(n.security_level), 0)::integer, count(n.security_level)::integer
  FROM (SELECT DISTINCT * FROM unnest(cxs, cys) AS t(cx, cy)) c
  JOIN network n
    ON n.gx BETWEEN c.cx << (13 - lvl) AND ((c.cx + 1) << (13 - lvl)) - 1
   AND n.gy BETWEEN c.cy << (13 - lvl) AND ((c.cy + 1) << (13 - lvl)) - 1
  GROUP BY c.cx, c.cy, net_group(n.net_type)
$$ LANGUAGE sql STABLE;
--> statement-breakpoint
-- Recalcule les cellules des trois niveaux qui contiennent les cellules de base (zoom 13) données.
CREATE FUNCTION refresh_grid_cells(gxs integer[], gys integer[]) RETURNS void AS $$
DECLARE
  lvl integer;
  cxs integer[];
  cys integer[];
BEGIN
  FOREACH lvl IN ARRAY ARRAY[13, 10, 7] LOOP
    SELECT array_agg(cx), array_agg(cy) INTO cxs, cys
    FROM (SELECT DISTINCT gx >> (13 - lvl) AS cx, gy >> (13 - lvl) AS cy FROM unnest(gxs, gys) AS t(gx, gy)) d;
    CONTINUE WHEN cxs IS NULL;
    DELETE FROM grid_cell g
    USING unnest(cxs, cys) AS c(cx, cy)
    WHERE g.z = lvl AND g.cx = c.cx AND g.cy = c.cy;
    INSERT INTO grid_cell SELECT * FROM grid_level_rows(lvl, cxs, cys);
  END LOOP;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Version des données : change à chaque recalcul, sert à invalider le cache des tuiles (Martin, navigateur).
CREATE FUNCTION bump_data_version() RETURNS void AS $$
  INSERT INTO app_setting (key, value) VALUES ('data_version', to_jsonb(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
$$ LANGUAGE sql;
--> statement-breakpoint
CREATE FUNCTION rebuild_grid() RETURNS integer AS $$
DECLARE k integer;
BEGIN
  TRUNCATE grid_cell;
  INSERT INTO grid_cell
  SELECT lvl::smallint, gx >> (13 - lvl), gy >> (13 - lvl), net_group(net_type), count(*), sum(qos),
         mode() WITHIN GROUP (ORDER BY channel_code(channel, frequency)) FILTER (WHERE channel IS NOT NULL),
         min(security_level), coalesce(sum(security_level), 0), count(security_level)
  FROM network, unnest(ARRAY[13, 10, 7]) AS lvl
  GROUP BY 1, 2, 3, 4;
  GET DIAGNOSTICS k = ROW_COUNT;
  PERFORM bump_data_version();
  RETURN k;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- L'estimation (phase 2) devient estimate_networks ; recalc_networks l'enveloppe et tient la grille à jour.
ALTER FUNCTION recalc_networks(text[]) RENAME TO estimate_networks;
--> statement-breakpoint
CREATE FUNCTION recalc_networks(bssids text[])
RETURNS TABLE (inserted integer, updated integer, deleted integer) AS $$
DECLARE
  old_gx integer[];
  old_gy integer[];
  new_gx integer[];
  new_gy integer[];
BEGIN
  SELECT array_agg(gx), array_agg(gy) INTO old_gx, old_gy FROM network WHERE bssid = ANY (bssids);
  RETURN QUERY SELECT * FROM estimate_networks(bssids);
  UPDATE network SET is_commercial = is_commercial_ssid(ssid)
  WHERE bssid = ANY (bssids) AND is_commercial IS DISTINCT FROM is_commercial_ssid(ssid);
  SELECT array_agg(gx), array_agg(gy) INTO new_gx, new_gy FROM network WHERE bssid = ANY (bssids);
  PERFORM refresh_grid_cells(coalesce(old_gx, '{}') || coalesce(new_gx, '{}'),
                             coalesce(old_gy, '{}') || coalesce(new_gy, '{}'));
  PERFORM bump_data_version();
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION refresh_network_lookups() RETURNS integer AS $$
DECLARE n integer;
BEGIN
  UPDATE network SET
    mac_kind = mac_kind(bssid, net_type),
    oui_vendor = oui_vendor(bssid, net_type),
    is_commercial = is_commercial_ssid(ssid),
    country_code = admin_code(geom, 'country'),
    region_code = admin_code(geom, 'region'),
    department_code = admin_code(geom, 'department'),
    commune_code = admin_code(geom, 'commune');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Filtres de la carte, partagés par les tuiles et l'API (liste d'une cellule).
-- Les paramètres sont validés par l'API (Zod) avant d'arriver ici.
CREATE TYPE map_filter AS (
  d_from timestamptz,
  d_to timestamptz,
  ssid_pat text,
  bssid_pat text,
  types net_type[],
  freenet boolean,
  commercial boolean
);
--> statement-breakpoint
CREATE FUNCTION like_escape(s text) RETURNS text AS $$
  SELECT replace(replace(replace(s, '\', '\\'), '%', '\%'), '_', '\_')
$$ LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE;
--> statement-breakpoint
CREATE FUNCTION parse_map_filter(q json) RETURNS map_filter AS $$
  SELECT ROW(
    CASE WHEN q ->> 'from' ~ '^\d{4}-\d{2}-\d{2}$' THEN (q ->> 'from')::date::timestamp AT TIME ZONE 'UTC' END,
    CASE WHEN q ->> 'to' ~ '^\d{4}-\d{2}-\d{2}$' THEN ((q ->> 'to')::date + 1)::timestamp AT TIME ZONE 'UTC' END,
    CASE WHEN nullif(trim(q ->> 'ssid'), '') IS NOT NULL THEN '%' || like_escape(trim(q ->> 'ssid')) || '%' END,
    CASE WHEN nullif(trim(q ->> 'bssid'), '') IS NOT NULL
      THEN like_escape(lower(replace(trim(q ->> 'bssid'), '-', ':'))) || '%' END,
    (SELECT array_agg(DISTINCT t::net_type)
     FROM unnest(string_to_array(q ->> 'types', ',')) AS g,
          unnest(CASE g WHEN 'wifi' THEN '{wifi}'::text[] WHEN 'ble' THEN '{ble,bt}'::text[]
                        WHEN 'cell' THEN '{gsm,lte,wcdma,cdma,nr}'::text[] ELSE '{}'::text[] END) AS t),
    coalesce(q ->> 'freenet' IN ('1', 'true'), false),
    coalesce(q ->> 'commercial' IN ('1', 'true'), false)
  )::map_filter
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Vrai si seuls les types sont filtrés : la grille pré-agrégée suffit.
CREATE FUNCTION map_filter_grid_ok(f map_filter) RETURNS boolean AS $$
  SELECT f.d_from IS NULL AND f.d_to IS NULL AND f.ssid_pat IS NULL AND f.bssid_pat IS NULL
     AND NOT f.freenet AND NOT f.commercial
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
CREATE FUNCTION map_filter_match(f map_filter, ssid text, bssid text, t net_type, sec smallint,
                                 commercial boolean, fs timestamptz, ls timestamptz)
RETURNS boolean AS $$
  SELECT (f.d_from IS NULL OR ls >= f.d_from)
     AND (f.d_to IS NULL OR fs < f.d_to)
     AND (f.ssid_pat IS NULL OR ssid ILIKE f.ssid_pat)
     AND (f.bssid_pat IS NULL OR bssid LIKE f.bssid_pat)
     AND (f.types IS NULL OR t = ANY (f.types))
     AND (NOT (f.freenet OR f.commercial)
          OR (f.freenet AND sec = 0 AND NOT commercial)
          OR (f.commercial AND commercial))
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Tuile vectorielle servie par Martin (fonction source « networks »).
--   z < individual_zoom : couche « cells », carrés de grille (128 par tuile) avec
--     n (réseaux), d (densité log2 ramenée au zoom 13), q (QoS moyen), ch (canal dominant),
--     smin (sécurité la plus fragile), savg (sécurité moyenne).
--   z ≥ individual_zoom : couche « networks », un carré de 8 px par réseau avec
--     bssid, ssid, t (wifi/ble/cell), q, ch, sec, d.
CREATE OR REPLACE FUNCTION networks_tile(z integer, x integer, y integer, query json)
RETURNS bytea AS $$
DECLARE
  world constant double precision := 40075016.68557849;
  h constant double precision := 20037508.342789244;
  lvl integer;
  rows_lvl integer;
  env geometry := ST_TileEnvelope(z, x, y);
  c double precision := world / 2 ^ z / 128;
  f map_filter := parse_map_filter(query);
  ind_zoom integer := coalesce((SELECT value::text::integer FROM app_setting WHERE key = 'individual_zoom'), 16);
  k integer;
  half double precision;
  tile bytea;
BEGIN
  IF z >= ind_zoom THEN
    half := world / 2 ^ z / 512 * 4;
    SELECT ST_AsMVT(mvt, 'networks', 4096, 'geom') INTO tile FROM (
      SELECT ST_AsMVTGeom(ST_MakeEnvelope(ST_X(n.geom) - half, ST_Y(n.geom) - half,
                                          ST_X(n.geom) + half, ST_Y(n.geom) + half, 3857),
                          env, 4096, 0, true) AS geom,
             n.bssid, coalesce(n.ssid, '') AS ssid, net_group(n.net_type) AS t, n.qos AS q,
             channel_code(n.channel, n.frequency) AS ch, n.security_level AS sec,
             round(log(2, greatest(1, (SELECT sum(g.n) FROM grid_cell g WHERE g.z = 13 AND g.cx = n.gx AND g.cy = n.gy)))::numeric, 2)::real AS d
      FROM network n
      WHERE n.geom && ST_Expand(env, half)
        AND map_filter_match(f, n.ssid, n.bssid, n.net_type, n.security_level, n.is_commercial, n.first_seen, n.last_seen)
      ORDER BY n.last_seen
    ) mvt WHERE geom IS NOT NULL;
    RETURN tile;
  END IF;

  IF z <= 13 AND map_filter_grid_ok(f) THEN
    lvl := CASE WHEN z <= 7 THEN 7 WHEN z <= 10 THEN 10 ELSE 13 END;
    k := 2 ^ (lvl - z);
    rows_lvl := (2 ^ lvl)::integer * 128;
    SELECT ST_AsMVT(mvt, 'cells', 4096, 'geom') INTO tile FROM (
      SELECT ST_AsMVTGeom(ST_MakeEnvelope(cx * c - h, cy * c - h, (cx + 1) * c - h, (cy + 1) * c - h, 3857),
                          env, 4096, 0, true) AS geom,
             sum(n)::integer AS n,
             round((log(2, sum(n)) - (13 - z))::numeric, 2)::real AS d,
             round(sum(qs)::numeric / sum(n), 1)::real AS q,
             (array_agg(ch ORDER BY n DESC, ch) FILTER (WHERE ch IS NOT NULL))[1] AS ch,
             min(smin) AS smin,
             round(sum(ssum)::numeric / nullif(sum(sn), 0), 1)::real AS savg
      FROM (
        SELECT g.cx / k AS cx, g.cy / k AS cy, g.n, g.qos_sum AS qs, g.ch, g.smin, g.ssum, g.sn
        FROM grid_cell g
        WHERE g.z = lvl
          AND g.cx >= x * 128 * k AND g.cx < (x + 1) * 128 * k
          AND g.cy >= rows_lvl - (y + 1) * 128 * k AND g.cy < rows_lvl - y * 128 * k
          AND (f.types IS NULL OR g.grp IN (SELECT DISTINCT net_group(t) FROM unnest(f.types) t))
      ) src
      GROUP BY cx, cy
    ) mvt WHERE geom IS NOT NULL;
    RETURN tile;
  END IF;

  WITH src AS (
    SELECT floor((ST_X(n.geom) + h) / c)::integer AS cx, floor((ST_Y(n.geom) + h) / c)::integer AS cy,
           channel_code(n.channel, n.frequency) AS channel, count(*) AS n, sum(n.qos) AS qs, min(n.security_level) AS smin,
           sum(n.security_level) AS ssum, count(n.security_level) AS sn
    FROM network n
    WHERE n.geom && env
      AND map_filter_match(f, n.ssid, n.bssid, n.net_type, n.security_level, n.is_commercial, n.first_seen, n.last_seen)
    GROUP BY 1, 2, 3
  )
  SELECT ST_AsMVT(mvt, 'cells', 4096, 'geom') INTO tile FROM (
    SELECT ST_AsMVTGeom(ST_MakeEnvelope(cx * c - h, cy * c - h, (cx + 1) * c - h, (cy + 1) * c - h, 3857),
                        env, 4096, 0, true) AS geom,
           sum(n)::integer AS n,
           round((log(2, sum(n)) - (13 - z))::numeric, 2)::real AS d,
           round(sum(qs)::numeric / sum(n), 1)::real AS q,
           (array_agg(channel ORDER BY n DESC, channel) FILTER (WHERE channel IS NOT NULL))[1] AS ch,
           min(smin) AS smin,
           round(sum(ssum)::numeric / nullif(sum(sn), 0), 1)::real AS savg
    FROM src GROUP BY cx, cy
  ) mvt WHERE geom IS NOT NULL;
  RETURN tile;
END
$$ LANGUAGE plpgsql STABLE PARALLEL SAFE;
--> statement-breakpoint
UPDATE network SET is_commercial = is_commercial_ssid(ssid);
--> statement-breakpoint
SELECT rebuild_grid();
