-- 1 000 000 réseaux synthétiques (base makemywd_bench uniquement) : 20 000 traces de 50 réseaux
-- autour de 15 agglomérations françaises, comme des trajets de wardriving.
SELECT setseed(0.42);
TRUNCATE network, grid_cell;
INSERT INTO network (bssid, net_type, ssid, security_level, channel, best_rssi, obs_count, session_count,
                     day_count, first_seen, last_seen, lat, lon, geom, qos, is_commercial)
WITH cities(lon, lat, w) AS (VALUES
  (2.35, 48.86, 30), (4.85, 45.76, 12), (5.37, 43.30, 10), (1.44, 43.60, 8), (7.26, 43.70, 6),
  (-1.55, 47.22, 6), (7.75, 48.58, 5), (3.06, 50.63, 7), (-0.58, 44.84, 6), (-1.68, 48.11, 4),
  (3.88, 43.61, 5), (0.69, 47.39, 3), (5.72, 45.19, 3), (4.03, 49.26, 2), (6.18, 48.69, 2)),
pick AS (SELECT lon, lat, sum(w) OVER (ORDER BY lon, lat) AS hi, sum(w) OVER () AS tot FROM cities),
walks AS (
  SELECT k, c.lon + (random() - 0.5) * 0.4 AS lon0, c.lat + (random() - 0.5) * 0.3 AS lat0,
         random() * 2 * pi() AS h, (random() - 0.5) * 0.06 AS bend
  FROM (SELECT k, random() * 115 AS r FROM generate_series(1, 20000) k) w
  CROSS JOIN LATERAL (SELECT lon, lat FROM pick WHERE hi >= w.r ORDER BY hi LIMIT 1) c
),
pts AS (
  SELECT k, j,
         lat0 + (j * 30 * sin(h + j * bend) + (random() - 0.5) * 60) / 111320 AS lat,
         lon0 + (j * 30 * cos(h + j * bend) + (random() - 0.5) * 60) / (111320 * cos(radians(lat0))) AS lon,
         random() AS r
  FROM walks, generate_series(1, 50) j
)
SELECT lpad(to_hex(k), 6, '0') || lpad(to_hex(j), 6, '0'),
       CASE WHEN r < 0.85 THEN 'wifi' WHEN r < 0.97 THEN 'ble' ELSE 'lte' END::net_type,
       CASE WHEN r < 0.1 THEN 'FreeWifi' WHEN r < 0.85 THEN 'Livebox-' || (k % 5000) END,
       CASE WHEN r < 0.85 THEN floor(random() * 6)::smallint END,
       CASE WHEN r < 0.85 THEN (ARRAY[1, 6, 11, 36, 44, 100, 112])[1 + floor(random() * 7)::int] END,
       -60 - floor(random() * 30)::smallint, 1 + floor(random() * 10)::int, 1 + floor(random() * 3)::int, 1,
       timestamptz '2024-01-01' + random() * interval '700 days', timestamptz '2026-01-01' + random() * interval '300 days',
       lat, lon, ST_Transform(ST_SetSRID(ST_MakePoint(lon, lat), 4326), 3857),
       floor(random() * 8)::smallint, r < 0.1
FROM pts;
\timing on
SELECT rebuild_grid() AS grid_rows;
\timing off
VACUUM ANALYZE network;
VACUUM ANALYZE grid_cell;
