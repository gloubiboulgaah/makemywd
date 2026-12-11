-- Carrés par réseau dès le zoom 16, sans filet (ADR-035, complète ADR-034). Au zoom 16, la grille a
-- 128 cases de 4 px par tuile : la taille des cellules de niveau 16 qu'elle remplace, si bien que la
-- carte ne change pas d'échelle, mais chaque réseau y a son carré. Les carrés remplissent leur case.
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
  -- Cases de la grille des carrés par tuile : 128 au zoom 16 (4 px, la taille des cellules de niveau
  -- 16 qu'elles remplacent), 64 au-delà (8 px, deux fois plus fines à chaque zoom).
  per integer := CASE WHEN z = 16 THEN 128 ELSE 64 END;
  slot double precision := world / 2 ^ z / per;
  ox integer := x * per; -- première case de la tuile (grille mondiale, lignes comptées depuis le sud)
  oy integer := ((2 ^ z)::integer - 1 - y) * per;
BEGIN
  -- Zoom ≥ 16 : un carré par réseau sur une grille de per × per cases par tuile (ADR-034, 035).
  -- Placement propre à la tuile (un réseau déplacé reste dans sa tuile) : les tuiles voisines ne se
  -- chevauchent jamais. Priorité à sa propre case : la meilleure QoS, puis le plus observé, puis le BSSID.
  IF z >= 16 THEN
    WITH net AS (
      SELECT n.*, (ST_X(n.geom) + h) / slot - ox AS fx, (ST_Y(n.geom) + h) / slot - oy AS fy
      FROM network n
      WHERE n.geom && env
        AND map_filter_match(f, n.ssid, n.bssid, n.net_type, n.security_level, n.is_commercial, n.first_seen, n.last_seen)
    ), inside AS (
      -- Coordonnées sur la grille mondiale, bords semi-ouverts : un réseau sur la limite n'appartient
      -- qu'à une tuile.
      SELECT net.*, count(*) OVER (PARTITION BY floor(fx), floor(fy)) AS same
      FROM net WHERE fx >= 0 AND fx < per AND fy >= 0 AND fy < per
    ), grid AS (
      SELECT array_agg(bssid ORDER BY qos DESC, obs_count DESC, bssid) AS ids,
             place_squares(array_agg(fx ORDER BY qos DESC, obs_count DESC, bssid),
                           array_agg(fy ORDER BY qos DESC, obs_count DESC, bssid), per) AS cells
      FROM inside
    ), placed AS (
      SELECT inside.*, (ox + u.cell % per) * slot - h AS x0, (oy + u.cell / per) * slot - h AS y0
      FROM grid, unnest(grid.ids, grid.cells) AS u(bssid, cell)
      JOIN inside ON inside.bssid = u.bssid
      WHERE u.cell IS NOT NULL
    )
    SELECT coalesce((
             SELECT ST_AsMVT(mvt, 'squares', 4096, 'geom') FROM (
               -- Le carré remplit sa case : des réseaux voisins forment un bloc continu.
               SELECT ST_AsMVTGeom(ST_MakeEnvelope(x0, y0, x0 + slot, y0 + slot, 3857),
                                   env, 4096, 0, true) AS geom,
                      bssid, obs_count AS o, scan_density(obs_count, 16) AS d, network_density(same, 13) AS dn,
                      best_rssi::real AS r, qos::real AS q, channel_code(channel, frequency) AS ch,
                      robustness AS smin, robustness::real AS savg
               FROM placed
             ) mvt WHERE geom IS NOT NULL), ''::bytea)
        || coalesce((
             SELECT ST_AsMVT(mvt, 'networks', 4096, 'geom') FROM (
               SELECT ST_AsMVTGeom(ST_Point(x0 + slot / 2, y0 + slot / 2, 3857), env, 4096, 0, true) AS geom,
                      bssid, coalesce(ssid, '') AS ssid, net_group(net_type) AS t, qos AS q,
                      channel_code(channel, frequency) AS ch, security_level AS sec, obs_count AS o
               FROM placed ORDER BY last_seen
             ) mvt WHERE geom IS NOT NULL), ''::bytea)
    INTO tile;
    RETURN tile;
  END IF;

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
-- Le dessin des tuiles change : nouvelle version de données, les tuiles en cache navigateur sont abandonnées.
SELECT bump_data_version();
