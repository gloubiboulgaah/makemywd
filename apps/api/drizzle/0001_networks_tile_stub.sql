-- Extensions (déjà créées par docker/initdb en local, utile pour une base neuve en prod).
CREATE EXTENSION IF NOT EXISTS postgis;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
-- Provisoire (phase 0) : Martin exige que la fonction existe au démarrage. Remplacée en phase 3.
CREATE OR REPLACE FUNCTION networks_tile(z integer, x integer, y integer, query json)
RETURNS bytea AS $$
  SELECT ''::bytea
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE;
