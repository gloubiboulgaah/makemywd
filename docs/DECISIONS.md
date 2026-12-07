# Journal des décisions (ADR courts)

Format : contexte → décision → conséquences. Les plus récentes en bas.

## ADR-001 — Stack (07/12/2026)
Versions stables vérifiées le 07/12/2026 (npm, GitHub, Docker Hub) : Node 26 LTS, pnpm 10, TypeScript 7, Vite 8, React 19, TanStack Router 1 / Query 5, MapLibre GL 6, ECharts 6, Tailwind 4, `radix-ui` 1, Hono 4, Zod 4, Drizzle ORM 0.45, pg 8, pg-copy-streams 7, pg-boss 12, csv-parse 7, `@node-rs/argon2` 2, Vitest 5, Playwright 1.65, Biome 2, Martin 2.0, Postgres 18 + PostGIS 3.7 (voir ADR-013).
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

## ADR-012 — L'API tourne en TypeScript natif (Node 26)
Node 26 exécute le TS par effacement des types : pas de `tsx`, pas d'étape de build pour l'API ni le paquet `shared`.
Contraintes : imports relatifs avec extension `.ts`, syntaxe effaçable uniquement (`erasableSyntaxOnly` : pas d'`enum`, pas de propriétés de paramètre). `tsc` (v7) sert seulement au typecheck.

## ADR-013 — Image Postgres construite localement
`postgis/postgis` n'est publiée qu'en amd64 (dev sur Mac ARM). `docker/db/Dockerfile` part de `postgres:18-trixie` (multi-arch, officielle) et ajoute `postgresql-18-postgis-3` depuis apt.postgresql.org. La CI (runner amd64) utilise `postgis/postgis:18-3.7`, même version.

## ADR-014 — IP client et limitation des tentatives
- **Par IP** (IPv6 regroupée par /64) : tentative réservée de façon synchrone avant la vérification argon2, blocage à 5 échecs / 15 min.
- **Global** : les vérifications sont **sérialisées** (une à la fois) et espacées d'au moins 100 ms, puis +250 ms par échec au-delà de 10 échecs en 15 min (plafond 5 s). Le débit est plafonné quel que soit le nombre de requêtes simultanées, et le bon mot de passe passe toujours (pas de verrouillage global du compte unique).
- Admission dans la file : au plus 3 vérifications en attente par IP (ou /64, pour plusieurs onglets), 20 au total ; sinon 503 + `Retry-After`. Risque résiduel accepté : une attaque distribuée (beaucoup d'IP, chacune limitée à 5 essais) peut retarder la connexion légitime, mais pas deviner le mot de passe à un débit utile.
- Mémoire bornée : 10 000 clés IP max (éviction de la plus ancienne), 30 horodatages d'échecs globaux max.
- `X-Forwarded-For` n'est lu que si `TRUST_PROXY=true` (derrière Traefik/Coolify), en prenant l'entrée la plus à droite (ajoutée par notre proxy) ; sinon l'adresse de la socket.

## ADR-015 — Tables métier en SQL brut, Drizzle pour les migrations
Les tables d'import et de réseaux (types PostGIS, colonnes générées, fonctions plpgsql) sont écrites en SQL dans des migrations custom Drizzle ; l'API les interroge avec `pg` et des requêtes SQL typées à la main. `src/db/schema.ts` ne décrit que les tables simples (session). Raison : l'essentiel de la logique est en PostGIS, un ORM n'y ajoute rien.

## ADR-016 — Un import = une transaction
Parse en flux → `COPY` dans une table temporaire → insertion dédoublonnée → rejets → recalcul des réseaux touchés → statut `done`, le tout dans une transaction. Un échec ou un redémarrage n'en laisse aucune trace partielle ; au démarrage, les fichiers restés `parsing`/`recalc` sont remis en file. La progression est écrite hors transaction (pool séparé) et publiée par `NOTIFY import_progress`, relayé en SSE (`GET /api/imports/events`).
Une file pg-boss unique (`import`) sérialise imports, suppressions et recalculs (`IMPORT_CONCURRENCY=1`, ADR-009) : pas de recalcul concurrent d'un même réseau. Les envois, eux, partent en parallèle.

## ADR-017 — Position provisoire des réseaux (phase 1)
En phase 1, `recalc_networks` calcule un barycentre pondéré (`obs_weight`) de toutes les observations, sans clustering. La phase 2 remplace ce calcul par DBSCAN + meilleure grappe dans la même fonction ; le reste du pipeline ne change pas.

## ADR-018 — Rejets
Motifs : identifiant absent, type inconnu, horodatage invalide (avant 2000 ou plus d'un jour dans le futur), coordonnées absentes, 0,0, hors bornes, précision > `GPS_MAX_ACCURACY_M` (50 m par défaut), RSSI hors [-130, -1], ligne tronquée. Les 1 000 premiers rejets d'un fichier sont gardés ligne par ligne pour le rapport téléchargeable ; au-delà, seulement comptés.

## ADR-019 — QoS : étalement 2D au lieu de la couverture angulaire
La SPEC demandait la « couverture angulaire des observations autour du barycentre ». Test à l'appui, elle ne détecte pas un réseau vu d'un seul côté : le barycentre pondéré est toujours *au milieu* des observations, donc des points alignés sur une route couvrent ~180° vus de lui.
Décision : mesurer l'**étalement 2D** de la meilleure grappe, `√(λmin/λmax)` des valeurs propres de la covariance des positions (en mètres). ≈ 0 pour une ligne ou un arc (vu d'un seul côté), ≈ 1 quand les observations entourent le réseau. Nul sous 3 points ou si l'écart-type sur l'axe principal est < 5 m (voiture stationnée + bruit GPS).
QoS = observations (1 → 0, 2–4 → 1, ≥ 5 → 2) + sessions (1 → 0, 2 → 1, ≥ 3 → 2) + jours distincts (1 → 0, ≥ 2 → 1) + étalement (< 0,25 → 0, 0,25–0,5 → 1, ≥ 0,5 → 2), plafonné à 7. Fonction SQL `network_qos`, testée.

## ADR-020 — Estimation : choix d'implémentation
- DBSCAN (`ST_ClusterDBSCAN`, minpoints 1) par bssid en Web Mercator, rayon `cluster_eps_m(type) / cos(lat)` (Wi-Fi 300 m, BLE/BT 100 m, cellule 2 km, réglables dans `app_setting`).
- Meilleure grappe : poids total max, puis `last_seen` max. Toutes les grappes dans `network_cluster`. « Déplacé » = au moins 2 grappes dont les périodes d'observation sont disjointes (`max(first_seen) > min(last_seen)`).
- Totaux du réseau (observations, sessions, jours, première/dernière vue) sur toutes les grappes ; QoS et position sur la meilleure.
- OUI : préfixe IEEE le plus long (MA-S 9, MA-M 7, MA-L 6 hexa). Adresse locale (bit 0x02) → `mac_kind = 'local'` (souvent randomisée). Rien pour les cellules.
- Limites : pays Natural Earth 1:50m (domaine public), régions/départements/communes Etalab 100 m (Licence Ouverte). Le géocodage inverse est fait au recalcul (`admin_code`), et `refresh_network_lookups()` ré-applique OUI et limites après `data:oui` / `data:admin`.
- Mesure (Mac de dev, 07/12/2026) : un fichier de 2 027 337 observations / 26 390 réseaux → analyse + COPY 58 s (~35 000 lignes/s), recalcul 43 s. Piste si besoin : parseur CSV maison plus rapide que csv-parse, recalcul par lots parallèles.
