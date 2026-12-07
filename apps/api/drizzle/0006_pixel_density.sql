-- Carte en pixels fins et nouvelles colorations (ADR-023).
--   · 256 cellules par côté de tuile (2 px sur une tuile de 512 px) : la tuile z montre les cellules de
--     niveau g = z + 1 (mêmes niveaux que la pyramide : 7, 10, 13, puis à la volée), jusqu'au niveau
--     source 16 (≈ 4,8 m à l'équateur, ≈ 3 m en France, l'ordre de la précision GPS) ; au-delà, les
--     cellules de niveau 16 grossissent avec le zoom.
--   · Plus de carrés individuels de 8 px : au zoom ≥ individual_zoom, une couche de points sert aux SSID
--     et à la sélection ; les cellules continuent de s'affiner jusqu'au réseau seul.
--   · Colorations : scans (d), réseaux (dn), signal (r), QoS (q), canal (ch), robustesse (smin, savg).
--   · Robustesse = niveau de sécurité diminué des failles connues (WPS, TKIP), voir network_robustness.

-- Robustesse 0–5 : 0 ouvert, 1 WEP ; au-delà, un point de moins par faille (WPS, TKIP), sans passer sous 1.
CREATE FUNCTION network_robustness(level smallint, auth text) RETURNS smallint AS $$
  SELECT CASE
    WHEN level IS NULL THEN NULL
    WHEN level <= 1 THEN level
    ELSE greatest(1, level
      - (coalesce(auth, '') ~* 'WPS')::integer
      - (level >= 3 AND coalesce(auth, '') ~* 'TKIP')::integer)::smallint
  END
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
ALTER TABLE network ADD COLUMN robustness smallint
  GENERATED ALWAYS AS (network_robustness(security_level, auth_mode)) STORED;
--> statement-breakpoint
-- smin / ssum / sn portent désormais la robustesse (et non plus le niveau brut).
ALTER TABLE grid_cell
  ADD COLUMN obs integer NOT NULL DEFAULT 0,
  ADD COLUMN rsum integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION grid_level_rows(lvl integer, cxs integer[], cys integer[])
RETURNS SETOF grid_cell AS $$
  SELECT lvl::smallint, c.cx, c.cy, net_group(n.net_type), count(*)::integer, sum(n.qos)::integer,
         mode() WITHIN GROUP (ORDER BY channel_code(n.channel, n.frequency)) FILTER (WHERE n.channel IS NOT NULL),
         min(n.robustness), coalesce(sum(n.robustness), 0)::integer, count(n.robustness)::integer,
         sum(n.obs_count)::integer, sum(n.best_rssi)::integer
  FROM (SELECT DISTINCT * FROM unnest(cxs, cys) AS t(cx, cy)) c
  JOIN network n
    ON n.gx BETWEEN c.cx << (13 - lvl) AND ((c.cx + 1) << (13 - lvl)) - 1
   AND n.gy BETWEEN c.cy << (13 - lvl) AND ((c.cy + 1) << (13 - lvl)) - 1
  GROUP BY c.cx, c.cy, net_group(n.net_type)
$$ LANGUAGE sql STABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION rebuild_grid() RETURNS integer AS $$
DECLARE k integer;
BEGIN
  TRUNCATE grid_cell;
  INSERT INTO grid_cell
  SELECT lvl::smallint, gx >> (13 - lvl), gy >> (13 - lvl), net_group(net_type), count(*), sum(qos),
         mode() WITHIN GROUP (ORDER BY channel_code(channel, frequency)) FILTER (WHERE channel IS NOT NULL),
         min(robustness), coalesce(sum(robustness), 0), count(robustness), sum(obs_count), sum(best_rssi)
  FROM network, unnest(ARRAY[13, 10, 7]) AS lvl
  GROUP BY 1, 2, 3, 4;
  GET DIAGNOSTICS k = ROW_COUNT;
  PERFORM bump_data_version();
  RETURN k;
END
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- Densité de scans d'une cellule de niveau g : log2(scans) − (18 − min(g, 16)). Au niveau source 16
-- (≈ un réseau par pixel), 4 scans → 0 (violet), 16 → 2, 64 → 4, 256 → 6 (jaune) ; chaque niveau plus
-- grossier retire 1, pour qu'une zone très parcourue reste jaune et une zone à peine traversée violette.
CREATE FUNCTION scan_density(obs bigint, g integer) RETURNS real AS $$
  SELECT round((log(2, greatest(obs, 1)) - (18 - least(g, 16)))::numeric, 2)::real
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Densité de réseaux : log2(réseaux) ramené à la cellule de 38 m (niveau 13), formule d'origine (ADR-021).
CREATE FUNCTION network_density(n bigint, g integer) RETURNS real AS $$
  SELECT round((log(2, greatest(n, 1)) - (13 - least(g, 13)))::numeric, 2)::real
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
-- Tuile vectorielle servie par Martin (fonction source « networks »).
--   couche « cells » (256 par tuile, niveau g = min(z + 1, 16)) : n, o (scans), d, dn, r (signal moyen, dBm),
--     q (QoS moyen), ch (canal dominant), smin / savg (robustesse la plus faible / moyenne).
--   z ≥ individual_zoom : couche « networks » (points) : bssid, ssid, t, q, ch, sec, o.
CREATE OR REPLACE FUNCTION networks_tile(z integer, x integer, y integer, query json)
RETURNS bytea AS $$
DECLARE
  world constant double precision := 40075016.68557849;
  h constant double precision := 20037508.342789244;
  per_tile constant integer := 256;
  g integer := least(z + 1, 16); -- niveau des cellules, plafonné au niveau source
  lvl integer;
  rows_lvl integer;
  env geometry := ST_TileEnvelope(z, x, y);
  c double precision := world / 2 ^ g / 128;
  f map_filter := parse_map_filter(query);
  ind_zoom integer := coalesce((SELECT value::text::integer FROM app_setting WHERE key = 'individual_zoom'), 16);
  k integer;
  tile bytea;
  points bytea;
BEGIN
  IF g <= 13 AND map_filter_grid_ok(f) THEN
    lvl := CASE WHEN g <= 7 THEN 7 WHEN g <= 10 THEN 10 ELSE 13 END;
    k := 2 ^ (lvl - g);
    rows_lvl := (2 ^ lvl)::integer * 128;
    SELECT ST_AsMVT(mvt, 'cells', 4096, 'geom') INTO tile FROM (
      SELECT ST_AsMVTGeom(ST_MakeEnvelope(cx * c - h, cy * c - h, (cx + 1) * c - h, (cy + 1) * c - h, 3857),
                          env, 4096, 0, true) AS geom,
             sum(n)::integer AS n,
             sum(obs)::integer AS o,
             scan_density(sum(obs)::bigint, g) AS d,
             network_density(sum(n)::bigint, g) AS dn,
             round(sum(rsum)::numeric / sum(n), 1)::real AS r,
             round(sum(qs)::numeric / sum(n), 1)::real AS q,
             (array_agg(ch ORDER BY n DESC, ch) FILTER (WHERE ch IS NOT NULL))[1] AS ch,
             min(smin) AS smin,
             round(sum(ssum)::numeric / nullif(sum(sn), 0), 1)::real AS savg
      FROM (
        SELECT g2.cx / k AS cx, g2.cy / k AS cy, g2.n, g2.obs, g2.rsum, g2.qos_sum AS qs, g2.ch,
               g2.smin, g2.ssum, g2.sn
        FROM grid_cell g2
        WHERE g2.z = lvl
          AND g2.cx >= x * per_tile * k AND g2.cx < (x + 1) * per_tile * k
          AND g2.cy >= rows_lvl - (y + 1) * per_tile * k AND g2.cy < rows_lvl - y * per_tile * k
          AND (f.types IS NULL OR g2.grp IN (SELECT DISTINCT net_group(t) FROM unnest(f.types) t))
      ) src
      GROUP BY cx, cy
    ) mvt WHERE geom IS NOT NULL;
  ELSE
    WITH src AS (
      SELECT floor((ST_X(n.geom) + h) / c)::integer AS cx, floor((ST_Y(n.geom) + h) / c)::integer AS cy,
             channel_code(n.channel, n.frequency) AS channel, count(*) AS n, sum(n.obs_count) AS obs,
             sum(n.best_rssi) AS rsum, sum(n.qos) AS qs, min(n.robustness) AS smin,
             sum(n.robustness) AS ssum, count(n.robustness) AS sn
      FROM network n
      WHERE n.geom && env
        AND map_filter_match(f, n.ssid, n.bssid, n.net_type, n.security_level, n.is_commercial, n.first_seen, n.last_seen)
      GROUP BY 1, 2, 3
    )
    SELECT ST_AsMVT(mvt, 'cells', 4096, 'geom') INTO tile FROM (
      SELECT ST_AsMVTGeom(ST_MakeEnvelope(cx * c - h, cy * c - h, (cx + 1) * c - h, (cy + 1) * c - h, 3857),
                          env, 4096, 0, true) AS geom,
             sum(n)::integer AS n,
             sum(obs)::integer AS o,
             scan_density(sum(obs)::bigint, g) AS d,
             network_density(sum(n)::bigint, g) AS dn,
             round(sum(rsum)::numeric / sum(n), 1)::real AS r,
             round(sum(qs)::numeric / sum(n), 1)::real AS q,
             (array_agg(channel ORDER BY n DESC, channel) FILTER (WHERE channel IS NOT NULL))[1] AS ch,
             min(smin) AS smin,
             round(sum(ssum)::numeric / nullif(sum(sn), 0), 1)::real AS savg
      FROM src GROUP BY cx, cy
    ) mvt WHERE geom IS NOT NULL;
  END IF;

  IF z >= ind_zoom THEN
    SELECT ST_AsMVT(mvt, 'networks', 4096, 'geom') INTO points FROM (
      SELECT ST_AsMVTGeom(n.geom, env, 4096, 0, true) AS geom,
             n.bssid, coalesce(n.ssid, '') AS ssid, net_group(n.net_type) AS t, n.qos AS q,
             channel_code(n.channel, n.frequency) AS ch, n.security_level AS sec, n.obs_count AS o
      FROM network n
      WHERE n.geom && env
        AND map_filter_match(f, n.ssid, n.bssid, n.net_type, n.security_level, n.is_commercial, n.first_seen, n.last_seen)
      ORDER BY n.last_seen
    ) mvt WHERE geom IS NOT NULL;
    -- Deux couches MVT se concatènent.
    tile := coalesce(tile, ''::bytea) || coalesce(points, ''::bytea);
  END IF;
  RETURN tile;
END
$$ LANGUAGE plpgsql STABLE PARALLEL SAFE;
--> statement-breakpoint
SELECT rebuild_grid();
