# Journal des décisions (ADR courts)

Format : contexte → décision → conséquences. Les plus récentes en bas.

## ADR-001 — Stack (07/12/2026)
Versions stables vérifiées le 07/12/2026 (npm, GitHub, Docker Hub) : Node 26 LTS, pnpm 10, TypeScript 7, Vite 8, React 19, TanStack Router 1 / Query 5, MapLibre GL 6, ECharts 6, Tailwind 4, `radix-ui` 1, Hono 4, Zod 4, Drizzle ORM 0.45, pg 8, pg-copy-streams 7, pg-boss 12, csv-parse 7, `@node-rs/argon2` 2, Vitest 5, Playwright 1.65, Biome 2, Martin 2.0, `postgis/postgis:18-3.7`.
Décision : stack de la SPEC §5, avec les ajustements des ADR suivants.

## ADR-002 — Fond de carte OpenFreeMap
Contexte : l'auto-hébergement Protomaps demande plusieurs Go pour la France ; serveur cible 4 Go RAM / 40 Go disque. Les tuiles raster d'openstreetmap.org ne se recolorent pas en Nightvision et leur politique d'usage déconseille les applis.
Décision : tuiles vectorielles **OpenFreeMap** (données OSM, schéma OpenMapTiles, sans clé), styles Nightvision et Standard écrits par nous. URL du fond dans `BASEMAP_URL`.
Conséquences : OpenFreeMap voit les zones consultées (seule exception à « rien vers un tiers », avec Nominatim si activé). `pmtiles` et `@protomaps/basemaps` ne sont pas installés. Passage en local possible (Planetiler sur extrait Geofabrik → PMTiles, même schéma → même style) sans changer le code.

## ADR-003 — Géocodeur Nominatim, désactivé par défaut
Nominatim (OSM) proxifié par l'API (l'IP du navigateur ne part pas), actif seulement si `GEOCODER_ENABLED=true`. L'UI avertit que la requête part vers un service externe.

## ADR-004 — Martin derrière l'API
L'API vérifie la session puis proxifie `/tiles/*` vers Martin, jamais exposé (réseau Docker interne). Même chemin en dev et en prod ; pas de config `auth_request` nginx à maintenir.

## ADR-005 — Upload en corps brut
`PUT /api/uploads?name=…` en flux direct vers le disque, avec SHA-256 calculé au fil de l'eau. Le multipart de Hono (`parseBody`) bufferise le fichier en mémoire ; le corps brut évite ça et XHR donne le % d'envoi réel.

## ADR-006 — Hook pre-commit : simple-git-hooks + script Node
Plus léger que lefthook (pas de binaire Go). `scripts/check-staged.mjs` refuse `.csv`, `.gz`, `.pmtiles`, `.mbtiles` hors `tests/fixtures/` et tout fichier > 5 Mo.

## ADR-007 — Rendu des carrés : polygones PostGIS + couche `fill`
Les carrés (cellules agrégées et réseaux individuels) sont des polygones générés par `networks_tile`, alignés sur la grille de la tuile (extent 4096) et rendus en `fill` sans antialiasing. Nets à tout zoom entier, pas de flou SDF, pas de collisions de symboles. Les colorations sont des expressions `fill-color` : changer de mode ne recharge pas les tuiles.

## ADR-008 — Dédoublonnage des observations par `file_ids int[]`
Clé unique `(bssid, seen_at, lat, lon)`. Une observation présente dans plusieurs fichiers est stockée une fois, avec la liste des fichiers. Supprimer un fichier retire son id et ne supprime que les observations devenues orphelines.

## ADR-009 — Dimensionnement 4 Go RAM
Postgres `shared_buffers=1GB`, `work_mem=32MB` ; un import traité à la fois par le worker (`IMPORT_CONCURRENCY=1`), recalcul en file singleton. Les envois restent parallèles.

## ADR-010 — Sécurité calculée à l'import
Le module `packages/shared/src/security.ts` mappe `AuthMode` → niveau 0–5 au parsing ; le niveau est stocké. Carte, filtres et stats lisent la même colonne, donc une seule source de vérité.

## ADR-011 — Session = fichier importé
Pour le QoS et les stats, une « session » de wardriving est un fichier source distinct.
