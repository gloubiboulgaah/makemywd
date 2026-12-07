-- Temps de génération des tuiles (EXPLAIN ANALYZE de networks_tile) sur la base de mesure.
CREATE TEMP TABLE probe(label text, z int, lon float8, lat float8, q json);
INSERT INTO probe VALUES
  ('France z5', 5, 2.35, 46.5, '{}'), ('France z6', 6, 2.35, 48.86, '{}'),
  ('Paris z8', 8, 2.35, 48.86, '{}'), ('Paris z11', 11, 2.35, 48.86, '{}'),
  ('Paris z13', 13, 2.35, 48.86, '{}'), ('Paris z14', 14, 2.35, 48.86, '{}'),
  ('Paris z15', 15, 2.35, 48.86, '{}'), ('Paris z16', 16, 2.35, 48.86, '{}'),
  ('Paris z8 types', 8, 2.35, 48.86, '{"types":"wifi"}'),
  ('France z5 ssid', 5, 2.35, 46.5, '{"ssid":"livebox-12"}'),
  ('France z5 dates', 5, 2.35, 46.5, '{"from":"2026-06-01"}'),
  ('Paris z8 dates', 8, 2.35, 48.86, '{"from":"2026-06-01"}'),
  ('Paris z11 freenet', 11, 2.35, 48.86, '{"freenet":"1"}'),
  ('Paris z13 bssid', 13, 2.35, 48.86, '{"bssid":"0001"}');
DO $$
DECLARE p record; x int; y int; t0 timestamptz; b bytea; ms float8;
BEGIN
  PERFORM networks_tile(5, 16, 11, '{}'); -- préchauffage
  FOR p IN SELECT * FROM probe LOOP
    x := floor((p.lon + 180) / 360 * 2 ^ p.z);
    y := floor((1 - ln(tan(radians(p.lat)) + 1 / cos(radians(p.lat))) / pi()) / 2 * 2 ^ p.z);
    t0 := clock_timestamp();
    b := networks_tile(p.z, x, y, p.q);
    ms := extract(epoch FROM clock_timestamp() - t0) * 1000;
    RAISE NOTICE '% | % ms | % Ko', rpad(p.label, 18), lpad(round(ms::numeric)::text, 5), round(coalesce(length(b), 0) / 1024.0);
  END LOOP;
END $$;
