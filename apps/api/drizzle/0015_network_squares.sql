-- Un carré par réseau à partir du zoom 17 (ADR-034) : au plus fort zoom, une cellule de niveau 16
-- (≈ 3 m) regroupait encore plusieurs réseaux, et ceux de même position (radios d'un même appareil,
-- fichiers immobiles) ne se sépareraient jamais. Grille invisible de cases de 8 px, alignée sur la
-- tuile : chaque réseau occupe la case de sa position, ou, si elle est prise, la case libre la plus
-- proche. Tous les carrés d'un zoom ont la même taille ; au zoom suivant, les cases sont deux fois plus
-- fines et les positions plus précises. La tuile porte la couche « squares » (mêmes propriétés de
-- coloration que « cells ») et la couche « networks » (points au centre des carrés, pour le SSID et la
-- sélection). En dessous de 17, rien ne change (ADR-023).

-- Place n réseaux sur une grille size × size (positions fx, fy en cases, dans [0, size[), par ordre de
-- priorité. 1er passage : chacun prend sa propre case si elle est libre. 2e passage : les autres, dans
-- l'ordre, prennent la case libre dont le centre est le plus proche de leur position (anneaux de plus en
-- plus larges ; à égalité, l'indice le plus petit). Renvoie l'indice ligne × size + colonne (ligne 0 au
-- sud) de chaque réseau, NULL si la grille est pleine.
CREATE FUNCTION place_squares(fx double precision[], fy double precision[], size integer)
RETURNS integer[] AS $$
DECLARE
  n integer := coalesce(cardinality(fx), 0);
  taken boolean[] := array_fill(false, ARRAY[size * size]);
  res integer[] := array_fill(NULL::integer, ARRAY[greatest(n, 1)]);
  free integer := size * size;
  cx integer;
  cy integer;
  idx integer;
  best integer;
  bestd double precision;
  d double precision;
  r integer;
BEGIN
  IF n = 0 THEN RETURN '{}'; END IF;
  FOR k IN 1..n LOOP
    idx := least(greatest(floor(fy[k])::integer, 0), size - 1) * size
         + least(greatest(floor(fx[k])::integer, 0), size - 1);
    IF NOT taken[idx + 1] THEN
      taken[idx + 1] := true;
      res[k] := idx;
      free := free - 1;
    END IF;
  END LOOP;
  FOR k IN 1..n LOOP
    CONTINUE WHEN res[k] IS NOT NULL;
    EXIT WHEN free = 0;
    cx := least(greatest(floor(fx[k])::integer, 0), size - 1);
    cy := least(greatest(floor(fy[k])::integer, 0), size - 1);
    best := NULL;
    r := 1;
    -- Un centre de l'anneau r est à au moins r − ½ case de la position : au-delà du meilleur, on s'arrête.
    WHILE r < size AND (best IS NULL OR r - 0.5 <= sqrt(bestd)) LOOP
      FOR j IN greatest(cy - r, 0)..least(cy + r, size - 1) LOOP
        FOR i IN greatest(cx - r, 0)..least(cx + r, size - 1) LOOP
          CONTINUE WHEN greatest(abs(i - cx), abs(j - cy)) <> r;
          idx := j * size + i;
          CONTINUE WHEN taken[idx + 1];
          d := (i + 0.5 - fx[k]) ^ 2 + (j + 0.5 - fy[k]) ^ 2;
          IF best IS NULL OR d < bestd OR (d = bestd AND idx < best) THEN
            best := idx;
            bestd := d;
          END IF;
        END LOOP;
      END LOOP;
      r := r + 1;
    END LOOP;
    taken[best + 1] := true;
    res[k] := best;
    free := free - 1;
  END LOOP;
  RETURN res;
END
$$ LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE;
--> statement-breakpoint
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
  px double precision := world / 2 ^ z / 512; -- mètres Mercator par pixel (tuile de 512 px)
  slot double precision := 8 * px; -- case de la grille des carrés : 64 par tuile
  ox integer := x * 64; -- première case de la tuile (grille mondiale, lignes comptées depuis le sud)
  oy integer := ((2 ^ z)::integer - 1 - y) * 64;
BEGIN
  -- Zoom ≥ 17 : un carré par réseau sur une grille de 64 × 64 cases par tuile (ADR-034). Placement
  -- propre à la tuile (un réseau déplacé reste dans sa tuile) : les tuiles voisines ne se chevauchent
  -- jamais. Priorité à sa propre case : la meilleure QoS, puis le plus observé, puis le BSSID.
  IF z >= 17 THEN
    WITH net AS (
      SELECT n.*, (ST_X(n.geom) + h) / slot - ox AS fx, (ST_Y(n.geom) + h) / slot - oy AS fy
      FROM network n
      WHERE n.geom && env
        AND map_filter_match(f, n.ssid, n.bssid, n.net_type, n.security_level, n.is_commercial, n.first_seen, n.last_seen)
    ), inside AS (
      -- Coordonnées sur la grille mondiale, bords semi-ouverts : un réseau sur la limite n'appartient
      -- qu'à une tuile.
      SELECT net.*, count(*) OVER (PARTITION BY floor(fx), floor(fy)) AS same
      FROM net WHERE fx >= 0 AND fx < 64 AND fy >= 0 AND fy < 64
    ), grid AS (
      SELECT array_agg(bssid ORDER BY qos DESC, obs_count DESC, bssid) AS ids,
             place_squares(array_agg(fx ORDER BY qos DESC, obs_count DESC, bssid),
                           array_agg(fy ORDER BY qos DESC, obs_count DESC, bssid), 64) AS cells
      FROM inside
    ), placed AS (
      SELECT inside.*, (ox + u.cell % 64) * slot - h AS x0, (oy + u.cell / 64) * slot - h AS y0
      FROM grid, unnest(grid.ids, grid.cells) AS u(bssid, cell)
      JOIN inside ON inside.bssid = u.bssid
      WHERE u.cell IS NOT NULL
    )
    SELECT coalesce((
             SELECT ST_AsMVT(mvt, 'squares', 4096, 'geom') FROM (
               -- Carré de 7 px dans sa case de 8 : un filet de séparation entre réseaux voisins.
               SELECT ST_AsMVTGeom(ST_MakeEnvelope(x0 + slot / 16, y0 + slot / 16, x0 + slot * 15 / 16,
                                                   y0 + slot * 15 / 16, 3857), env, 4096, 0, true) AS geom,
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
-- Le dessin des tuiles change : nouvelle version de données, les tuiles en cache navigateur (immutable) sont abandonnées.
SELECT bump_data_version();
