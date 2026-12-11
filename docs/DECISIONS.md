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

## ADR-021 — Tuiles réseaux : pyramide pré-agrégée et filtres
- **Grille** : 128 cellules par côté de tuile (4 px sur une tuile de 512 px). Une cellule au zoom z est alignée sur la grille de tuile, donc nette à tout zoom entier.
- **Pyramide** `grid_cell` aux zooms 7, 10 et 13 (cellules ≈ 2,4 km, 306 m, 38 m), clé `(z, cx, cy, grp)` avec grp = wifi / ble / cell : n, somme des QoS, canal dominant, sécurité min, somme et nombre. Une tuile au zoom z ≤ 13 sans filtre (ou filtrée par type seulement) lit le niveau L ≥ z le plus proche et regroupe 2^(L − z) × 2^(L − z) cellules. Une première version à un seul niveau, découpée par type/canal/sécurité, gardait ~1 ligne par réseau et ne servait à rien aux zooms faibles (1,6 s au zoom 5 sur 1 M).
- **Canal dominant** d'une cellule fusionnée : celui de la sous-cellule la plus peuplée (approximation assumée, testée) ; les canaux 6 GHz sont codés `1000 + canal` (`channel_code`) pour ne pas se confondre avec le 2,4/5 GHz.
- **Avec filtres** (dates, SSID, BSSID, FreeNet, commercial) ou au-delà du zoom 13 : agrégation à la volée sur `network` (index GiST, trigramme SSID, préfixe BSSID). Zoom ≥ `individual_zoom` (16, dans `app_setting`) : un carré de 8 px par réseau avec SSID.
- **Maintenance** : `recalc_networks` enveloppe l'estimation (`estimate_networks`) et recalcule les cellules des 3 niveaux touchées (anciennes et nouvelles positions) ; test d'égalité avec `rebuild_grid()`.
- **Filtres** : un seul schéma Zod (`mapFilterSchema`, packages/shared) valide la query string avant Martin (le proxy ne laisse passer que `/tiles/networks/z/x/y`) ; en SQL, `parse_map_filter` + `map_filter_match` servent aux tuiles et à la liste d'une cellule (`GET /api/networks?cell=z/cx/cy`). « Possible FreeNet » = ouvert et SSID hors motifs commerciaux (`commercial_ssid_patterns`, expressions régulières dans `app_setting`).
- **Cache** : `bump_data_version()` à chaque recalcul ; le client ajoute `v=<version>` aux URL de tuiles, servies avec `Cache-Control: private, max-age=604800, immutable`. Après un import, la version change, donc les caches de Martin et du navigateur ne servent jamais de tuile périmée.
- **Densité** : `d = log2(n) − (13 − z)`, densité ramenée à la cellule de 38 m pour que les couleurs restent comparables d'un zoom à l'autre. *Remplacé par ADR-023 (densité de scans ; cette formule devient la coloration « networks »).*
- **Mesure** (`pnpm --filter @makemywd/api bench:tiles`, base `makemywd_bench`, 1 000 000 de réseaux synthétiques, Mac de dev, 07/12/2026) :

  | Tuile | ms | Ko |
  |---|---|---|
  | France z5 / z6 | 25 / 10 | 15 |
  | Paris z8 / z11 / z13 | 83 / 178 / 23 | 44 / 369 / 91 |
  | Paris z14 / z15 / z16 | 39 / 3 / 1 | 24 / 6 / 3 |
  | z8, filtre type | 51 | 44 |
  | z5, filtre SSID | 58 | 6 |
  | z5 / z8, filtre de dates | 1 186 / 575 | 15 / 42 |
  | z11, FreeNet | 276 | 140 |

  Sans filtre, tout est sous 200 ms. Les filtres de dates aux zooms faibles parcourent beaucoup de réseaux (≈ 1 s) : acceptable pour un outil mono-utilisateur, la tuile est ensuite en cache. Piste si besoin : niveau de pyramide par mois.

## ADR-022 — Carte côté client
- MapLibre GL 6. Fond OpenFreeMap (TileJSON `url`), styles Nightvision et Standard écrits à la main sur le schéma OpenMapTiles (`apps/web/src/map/basemap.ts`), lueur Nightvision = trait large flouté sous les routes principales.
- **Pas de `glyphs` ni de sprite** : les libellés sont dessinés avec IBM Plex Sans déjà servie par l'appli (mode polices locales de MapLibre ≥ 5.11). Aucun serveur de polices tiers ; la hiérarchie passe par la taille et la couleur.
- Couches réseaux insérées sous le premier libellé du fond ; SSID au-dessus. Changer de coloration = `setPaintProperty` ; changer de filtres = `setTiles` ; changer de fond = diff de style, la source des réseaux est conservée.
- Avec Vite, le worker MapLibre est fourni par `setWorkerUrl(…?worker&url)` (obligatoire en v6 avec un bundler). La page carte est chargée à la demande (MapLibre ≈ 1,1 Mo hors du bundle principal).
- **Coloration sécurité** (devenue « robustness », ADR-023) : réseau individuel = son niveau ; cellule agrégée = sécurité **moyenne** interpolée (la plus fragile colorait presque toutes les cellules denses en rouge) ; la plus fragile reste dans la tuile (`smin`). Palette validée (skill dataviz) sur le fond Nightvision : CVD ΔE ≥ 10, vision normale ΔE ≥ 15, contraste ≥ 3:1 ; l'ordre rouge → vert de la SPEC est conservé, et la légende et la fiche affichent toujours le libellé (jamais la couleur seule).
- État de carte dans l'URL (`lat`, `lon`, `z`, `coloring`, `view`, `labels`, filtres), validé clé par clé ; « Enregistrer par défaut » stocke cet état dans `app_setting.map_defaults`.
- Phase 6 : la CSP devra autoriser `tiles.openfreemap.org` (connect-src), `worker-src 'self' blob:` et les images `data:` de MapLibre.

## ADR-023 — Carte en pixels fins, densité de scans, six colorations
Contexte : sur WiGLE, les pixels restent petits et nombreux à tous les zooms et s'affinent en zoomant ; le jaune marque ce qui a été le plus scanné. Nos carrés individuels de 8 px à partir du zoom 16 cassaient cette lecture.
- **256 cellules par côté de tuile** (2 px sur une tuile de 512 px, 2 à 4 px selon le zoom fractionnaire). La tuile z montre les cellules de niveau g = z + 1 (même grille que la pyramide 7 / 10 / 13, à la volée au-delà). `tileSize: 256` côté MapLibre aurait donné le même rendu sans toucher au SQL, mais MapLibre 6 refuse une source vectorielle qui n'est pas en 512.
- **Niveau source 16** (≈ 4,8 m à l'équateur, ≈ 3 m en France, l'ordre de la précision GPS) : jusque-là les cellules s'affinent ; au-delà elles grossissent avec le zoom. Plus de carrés individuels : au zoom ≥ `individual_zoom` (16), une couche de **points** `networks` porte SSID, survol et sélection. Un clic sur une cellule d'un seul réseau ouvre directement sa fiche.
- **Densité = nombre de scans** (somme des observations des réseaux de la cellule) : `d = log2(scans) − (18 − min(g, 16))`. Au niveau source, 4 scans → 0 (violet), 16 → 2, 64 → 4, 256 → 6 (jaune) ; chaque niveau plus grossier retire 1.
- **Six colorations**, chacune dans sa propre famille de teintes, jamais affichées ensemble :

  | id | menu | propriété | dégradé |
  |---|---|---|---|
  | `density` | scans — densité de scans | `d` | feu : violet → magenta → orange → jaune (WiGLE) |
  | `networks` | networks — densité de réseaux | `dn = log2(n) − (13 − min(g, 13))` (formule ADR-021) | glace : bleu nuit → cyan → blanc |
  | `signal` | signal — force du signal reçu | `r`, moyenne des meilleurs RSSI (dBm) | gris → blanc, −95 à −45 dBm |
  | `qos` | QoS — qualité de l'estimation | `q` | bronze → sable |
  | `channel` | channel — canal par bande | `ch` | catégoriel (inchangé) |
  | `security` | robustness — sécurité et failles | `savg` / `smin` | rouge → vert (ordre de la SPEC) |

  Validateur dataviz sur les couleurs de signature : contraste ≥ 3:1 partout ; le cyan « networks » et le bleu 2,4 GHz du canal restent proches (ΔE 12,7), accepté car ces colorations ne se superposent jamais.
- **Robustesse** = niveau de sécurité diminué d'un point par faille repérée dans l'AuthMode (WPS, TKIP au-delà de WPA), sans descendre sous 1 (0 ouvert et 1 WEP inchangés) : fonction `network_robustness`, colonne générée `network.robustness`, agrégée dans `grid_cell` (smin / ssum / sn). La fiche réseau affiche la robustesse et les failles.
- **Mesure** (même base de 1 M réseaux répartis uniformément sur Paris, pire cas : toutes les cellules sont pleines) : z5 43 ms (60 Ko), z8 151 ms (202 Ko), z11 416 ms (999 Ko), z13 74 ms, z14–z16 ≤ 13 ms ; z5 filtré par dates 1,45 s. Les tuiles pèsent environ 4 fois plus qu'avec 128 cellules ; sur des traces réelles (le long des routes), la plupart des cellules sont vides.

## ADR-024 — Statistiques : définitions
- Une route par onglet (`/api/stats/{general,timeline,ssids,radio,geo,devices,processing}`), requêtes dans
  `apps/api/src/stats/queries.ts`, chaque chiffre vérifié sur données synthétiques (`test/stats.test.ts`).
- Jours comptés dans `STATS_TZ` (défaut `Europe/Paris`). « Nouveau » = `first_seen` du réseau ce jour-là.
- « Avec position » = total : les observations sans coordonnées sont rejetées à l'import.
- Chiffrement : `encryption_category(security_level)` (5 WPA3, 3–4 WPA2, 2 WPA, 1 WEP, 0 aucun, null inconnu).
  Couleurs ordinales rouge → vert validées au validateur dataviz ; « inconnu » neutre.
- SSID par défaut : motifs regex dans `app_setting.default_ssid_patterns` (modifiables sans migration).
- Fichiers « aujourd'hui / il y a 1 / 2 jours » : fichiers terminés, par date d'envoi ; « en file » = queued, parsing, recalc.
- Exception assumée au principe « un seul axe » : le graphe « Réseaux Wi-Fi dans le temps » garde barres
  quotidiennes + total cumulé sur deux axes, comme WiGLE (SPEC §4.2).
- Graphiques ECharts (imports modulaires, chargés seulement sur `/stats`) habillés par un thème construit
  depuis les tokens de `theme.css`. Zoom : sélection de plage, molette ; double-clic pour revenir. Lissage = moyenne glissante N jours.
- Classements en tableaux HTML (barres CSS) plutôt qu'en canvas : lisibles, accessibles, sans légende.

## ADR-025 — Accueil
- Bande de chiffres : réseaux Wi-Fi uniques (+ BT et cellules), nouveaux aujourd'hui, observations Wi-Fi,
  part « ouverts ou fragiles » = robustesse ≤ 1 (même échelle que la coloration de la carte), dernier import terminé.
- Anneaux (1/3) : chiffrement, types, bandes (couleurs des canaux de la carte), 5 premiers constructeurs + « Autres ».
  Palette catégorielle fixe `CATEGORICAL` (référence du skill dataviz, validée sur `--color-panel`).
- Carte (2/3) : même `MapCanvas` que `/map`, avec les préférences enregistrées et la légende, sans panneau ;
  « Ouvrir en plein écran » transmet la caméra courante. MapLibre et ECharts restent chargés à la demande.
- Les briques de `/stats` (anneaux, séries, panneaux) sont partagées dans `stats/ui.tsx`.

## ADR-026 — Position affinée par la force du signal (remplacé par ADR-028)
- Constat : le barycentre pondéré reste dans l'enveloppe des points d'observation, donc un réseau vu depuis
  une trace GPS est toujours placé sur la trace.
- `refine_positions` (migration 0008, appelée par `recalc_networks` après l'estimation) cherche, autour du
  barycentre de la meilleure grappe, la position qui minimise la variance pondérée de `rssi + 10·n·log10(d)`
  (affaiblissement log-distance ; la puissance d'émission P0 est inconnue donc éliminée). Candidats : barycentre
  + 7 anneaux (10 à 150 m) × 16 directions ; pénalité `lambda`·(écart/50 m)² pour rester près de la trace à score égal.
- Garde-fous : wifi/ble/bt uniquement (pas les cellules) ; au moins 4 observations ; écart-type latéral de la trace
  ≥ 10 m. Sur une trace rectiligne le côté est indéterminé (symétrie miroir) : le barycentre est conservé.
- Réglages dans `app_setting.trilateration` (`min_obs`, `exponent` = 3, `lambda`, `min_spread_m`, `max_offset_m`).
- Test : trace en L, point d'accès à 48 m du barycentre → erreur 13 m au lieu de 48 m.
- Limite : un réseau vu une ou deux fois reste au point GPS ; il faut plusieurs passes de directions différentes.
  Après la mise à jour : `pnpm mwd recalc` pour réestimer l'existant.

## ADR-027 — Routes du fond masquables
- Option `roads` (défaut vrai) dans l'état de carte (URL, « Set default ») : masque lignes, lueur, bordures et noms
  de rues du fond ; les voies ferrées restent. Bascule par visibilité des couches, sans recharger le style.

## ADR-028 — Position : moyenne a posteriori, et recalcul de l'existant (remplacé par ADR-029)
Contexte : les réseaux apparaissaient tous sur la trace GPS. Trois causes cumulées :
1. la migration 0008 n'a jamais recalculé les réseaux existants (contrairement aux migrations 0003 à 0006) :
   `refine_positions` n'avait tourné sur aucun réseau importé avant elle ;
2. même recalculé, l'ancien garde-fou `min_spread_m = 10` excluait 907 des 966 réseaux à ≥ 4 observations
   (un virage de 18 m sur 140 m a un écart latéral de 6 m, indiscernable du bruit GPS d'une ligne droite) ;
3. la recherche par anneaux (10, 20, 35, 50, 75, 100, 150 m × 16 directions) laissait des trous de 30 m,
   et le poids `(rssi + 100)²` dans les résidus donnait tout le poids aux mesures fortes, ce qui choisissait
   un bord de route arbitraire quand la géométrie était symétrique.

Décision : remplacer le minimum de variance par une **moyenne a posteriori** sur une grille de positions
autour du barycentre (vraisemblance profilée sur P0, bruit `sigma_db = 6`, prior de proximité `prior_m = 30`
par rapport à l'observation la plus proche), puis passe fine de 2,5 m. Paramètres dans `app_setting.trilateration`.
Sur une trace rectiligne les deux côtés sont symétriques : la moyenne reste sur la trace (aucun côté inventé).
Sur un virage, un carrefour ou deux passes, la vraisemblance tranche et la moyenne sort de la trace.
`network.geo_sigma` stocke la dispersion a posteriori (m, 1 σ, ambiguïté de côté comprise) et la fiche l'affiche.
`min_obs = 4` (à 3 observations, le modèle peut s'ajuster exactement : dispersion artificiellement nulle).
Enfin, la migration 0009 recalcule **tous** les réseaux, comme les migrations de phase 2/3.

Conséquences mesurées sur les données de dev (2 fichiers, 14 097 observations, 3 950 réseaux) : 966 réseaux
affinés (24 %), déplacement médian 7 m, p90 20 m, p99 53 m ; 646 bougent de plus de 5 m. Les traces
rectilignes restent sur la route, les carrefours en sortent. Sans vérité terrain, la précision absolue reste
limitée par le multipath et la puissance d'émission inconnue : c'est une estimation, pas un relevé.
Après un changement d'algorithme : `pnpm mwd recalc`.

## ADR-029 — Position : puissance calibrée et a priori bâtiments
Contexte : malgré l'ADR-028, les points d'accès restaient sur la trace. 75 % des réseaux ont moins de 4
observations et n'étaient pas estimés ; sur une rue droite, le signal ne dit pas de quel côté est l'AP
(une trace et son reflet donnent les mêmes mesures). WiGLE utilise une moyenne GPS pondérée par RSSI² et
reste aussi sur la trace. Cause côté capture : GhostESP (v2.2) n'écrit une ligne que si le RSSI change de
plus de 3 dB depuis la dernière écrite, et balaie ~38 canaux × 125 ms (~5 s par balayage).

Décision (migrations 0010 et 0011) :
- **Puissance à 1 m (P0) en a priori gaussien** au lieu d'être éliminée : vraisemblance marginale
  `−n·Var(r)/(2σ²) − (moy(r) − μ)²/(2(τ² + σ²/n))`. Calibré sur nos réseaux bien observés (≥ 10 obs) :
  Wi-Fi μ = −42 dBm, τ = 11 dB, σ ≈ 6,5 dB (2,4 et 5 GHz comparables). Le Wi-Fi est estimé **dès
  1 observation** (anneau de distance probable) ; BLE/BT gardent 4 observations minimum (P0 très variable).
- **A priori bâtiments** : emprises de la couche `building` des tuiles OpenFreeMap z14 (même fournisseur
  que le fond, aucun nouveau tiers). Tuiles couvrant les réseaux ± 160 m, lues une fois (`building_tile`),
  multipolygones éclatés (une tuile fusionne des milliers de bâtiments). Poids
  `0,05 + 0,95·exp(−(d/8 m)²/2)`. Lecture automatique après chaque import (`BUILDINGS_FETCH`, défaut
  vrai, un échec réseau n'invalide pas l'import) ou `pnpm data:buildings` (`-- --all` : recalcule aussi
  les tuiles déjà lues).
- Grille uniforme de 10 m sur 125 m (aires égales). Sans bâtiment autour : moyenne a posteriori (une rue
  droite ne s'invente pas de côté). Avec bâtiments : **mode a posteriori** affiné en moyenne locale sur une
  grille de 2,5 m, donc l'AP est placé dans le bâtiment le plus probable. `geo_sigma` est mesuré autour de
  l'estimation sur toute la grille : il inclut l'ambiguïté de côté. La fiche affiche « estimée par le
  signal, ±X m ».
- Performance : candidats en points indexés, distance par recherche latérale GiST, tables temporaires
  analysées et en `fillfactor` 50 (la 0010 faisait 2,8 ms par candidat sur des multipolygones géants).
- Mesures sur les données de dev (3 950 réseaux, 6 tuiles, 27 783 bâtiments) : tous les réseaux Wi-Fi sont
  estimés (24 % avant) ; distance médiane à la trace 21 à 28 m (5 m avant), 95 % placés dans un
  bâtiment ; `geo_sigma` médian ~55 m (ambiguïté de côté comprise). Recalcul complet : ~2 min
  (~30 ms par réseau entouré de bâtiments). Précision absolue non mesurable sans vérité terrain.
- Améliorer la capture reste le levier principal : canaux restreints (`hop 1,6,11,36,40,44,48,100`),
  second ESP32 en GhostLink (2,4/5 GHz séparés), passages par plusieurs rues.

## ADR-030 — Position : radios d'un même appareil et précision GPS
Contexte : une box émet sur 2,4 et 5 GHz avec des BSSID voisins (seul le dernier chiffre change). Estimées
séparément, les deux radios d'un même appareil se retrouvaient à 23 à 70 m l'une de l'autre, avec un
`geo_sigma` de 11 à 17 m qui affichait une fausse confiance.

Décision (migration 0012) :
- **Radios sœurs** : réseaux Wi-Fi de même préfixe sur 16 caractères (`aa:bb:cc:dd:ee:f`), à moins de
  `colocate_m` (150 m) de la radio la plus observée du groupe. Position commune estimée conjointement
  (chaque radio garde sa propre puissance à 1 m : 2,4 et 5 GHz n'émettent pas pareil) ; recalculer une
  radio recalcule ses sœurs (`colocated_bssids`). Les ambiguïtés se croisent : une radio vue d'une rue et
  sa sœur vue d'une autre désignent ensemble un seul point.
- **Précision GPS intégrée** : la position réelle d'une mesure suit N(point GPS, a²), a = précision
  déclarée × 1,5 (`gps_acc_factor`, `gps_acc_default` 5 m si absente). Distance effective `√(d² + a²)` et
  variance `σ² + (10n/ln10)²·a²/(d² + 2,44a²)`. Un signal fort mesuré avec un GPS imprécis pèse moins.
- Limite constatée : cette pondération ne corrige pas un GPS **biaisé** (voir ADR-031). Tests : deux rues
  croisées → position commune à moins de 15 m ; préfixes différents ou sœurs à plus de 150 m → séparés.

## ADR-031 — Position fixe d'un fichier enregistré immobile
Contexte : la Freebox de l'utilisateur restait à 60–100 m de chez lui. Toutes ses mesures viennent de deux
sessions enregistrées à domicile, immobile en intérieur : le GPS annonçait 12 à 23 m de précision mais
s'est trouvé à 70–150 m du logement toute la session, et la box, captée à −31 dBm, n'a jamais été mesurée
à moins de 70 m d'après lui. Aucun modèle de signal ne corrige un GPS biaisé. Une détection automatique de
l'immobilité (réseau fort dont les positions s'étalent alors que les réseaux visibles ne changent pas) a
été essayée puis abandonnée : GhostESP ne journalise un réseau que si son signal varie de plus de 3 dB,
il ne reste que 3 mesures fortes en 7 minutes sur une des deux sessions.

Décision (migration 0013) : l'utilisateur indique la **position fixe** d'un fichier enregistré immobile
(journal d'import → « Position fixe », saisie « lat, lon » recopiée de la légende de la carte).
`source_file.fixed_lat/fixed_lon` ; à l'estimation, les mesures de ce fichier sont replacées à cette
position avec une précision `fixed_acc_m` (10 m), le point GPS d'origine est conservé (réversible).
Enregistrer ou retirer la position recalcule les réseaux du fichier (`PUT /api/imports/:id/fixed-position`,
corps `{lat, lon}` ou `null`). Simulation sur les données de dev (annulée) : les 4 BSSID de la box passent
de 59–69 m à moins de 5 m du logement, les 99 réseaux captés depuis le logement se déplacent de 77 m en
médiane (le biais du GPS).

## ADR-032 — Vérifications simples du GPS
Contexte : un GPS peut sauter ou dériver ; un réseau capté fort donne pourtant une borne sûre sur la
distance (« capté à −45 dBm, il ne peut pas être à 75 m »). Plutôt qu'un SLAM complet (estimation
conjointe des positions de scan et des réseaux, propagation de confiance), deux contrôles simples, faits
avant le recalcul d'un fichier (`check_gps`, migration 0014) :
- **Saut** : un point GPS à plus de max(40 m, 3 × précision) de la médiane des positions du fichier sur
  ±20 s.
- **Repère** : réseau Wi-Fi bien placé (`geo_sigma` ≤ 30 m, vu sur ≥ 2 sessions) capté à ≥ −55 dBm dans
  les ±15 s. Avec une puissance à 1 m d'au plus −20 dBm, la portée maximale est `10^((−20 − rssi)/30)`
  (7 m à −45 dBm). Si le point GPS est plus loin que portée + dispersion du repère + 25 m, il est douteux.
Les points douteux (`observation.gps_err`, écart estimé) sont **écartés** de l'estimation par le signal
(les pondérer par leur écart biaisait : le modèle `√(d² + a²)` les place tous à ~a mètres), sauf si une
radio n'a que des points douteux. L'origine de la recherche devient le barycentre des mesures pondéré par
le signal et la précision GPS (les points douteux ne l'attirent plus). La dispersion `geo_sigma` est
bornée par la meilleure précision de position des mesures : 143 mesures au même endroit donnaient
±0,3 m (la vraisemblance les compte comme indépendantes).
Données de dev : 1,2 % des points du trajet en voiture écartés ; les deux sessions à domicile sont
presque entièrement signalées. Limite assumée : un réseau vu uniquement depuis des points douteux garde
une position incertaine (sa dispersion le dit) ; la position fixe (ADR-031) reste la correction.
Seuils dans `app_setting.trilateration` (`jump_*`, `anchor_*`).

## ADR-033 — Séries temporelles à la minute
Les sessions de scan durent de quelques minutes à une demi-heure : la série par jour ne montrait que
quelques barres. Les deux graphes temporels (statistiques et accueil) passent sur un axe du temps à la
minute (`Timeline.minutes`, minutes avec au moins un nouveau réseau, heure locale `STATS_TZ`) ; les jours
restent visibles en bandes de fond légendées par leur total. Infobulle : minute, nouveaux de la minute,
cumul, total du jour. Zoom sans filtrage (`filterMode: 'none'`) pour garder axes et cumul hors des
sessions. Le lissage devient une moyenne glissante sur N minutes (minutes absentes comptées à zéro). Les
séries par jour de l'API sont conservées.


## ADR-034 — Un carré par réseau à partir du zoom 17
Contexte : au plus fort zoom, une cellule de niveau 16 (≈ 3 m) regroupait encore plusieurs réseaux, et la
moitié des réseaux partagent exactement leur position avec un autre (radios d'un même appareil, ADR-030 ;
fichiers immobiles, ADR-031) : aucune cellule plus fine ne les séparerait. Complète ADR-023 au-delà du
zoom 16.
- **Zoom de tuile ≥ 17** : plus de couche `cells`, une couche `squares` (un carré par réseau, mêmes
  propriétés de coloration : `o`, `d`, `dn`, `r`, `q`, `ch`, `smin`, `savg`) et la couche `networks` en
  points au centre des carrés (SSID, sélection).
- **Grille invisible** de 64 × 64 cases de 8 px par tuile (≈ 3,3 m au zoom 17 en France, deux fois plus
  fine à chaque zoom). Tous les carrés d'un zoom ont la même taille (7 px, filet de 1 px).
- **Placement** (`place_squares`) : 1er passage, chaque réseau prend la case de sa position si elle est
  libre (priorité : QoS, puis observations, puis BSSID) ; 2e passage, les autres prennent la case libre
  dont le centre est le plus proche de leur position (anneaux croissants). Au zoom suivant, les cases
  rétrécissent et les réseaux se rapprochent de leur position. `dn` = log2(réseaux qui visaient la même
  case).
- **Par tuile** : un réseau déplacé reste dans sa tuile (près d'un bord, il part vers l'intérieur) ;
  les tuiles voisines ne se chevauchent jamais et n'ont rien à se partager. Coordonnées de case sur la
  grille mondiale : un réseau sur une limite n'appartient qu'à une tuile. Tuile pleine (> 4 096 réseaux)
  : les derniers ne sont pas dessinés (jamais vu sur des traces réelles à ce zoom).
- Rejeté : découper une case partagée en sous-carrés plus petits (tailles inégales, illisibles à
  14 réseaux) ; affiner les cellules sans limite (ne sépare pas les positions identiques).
- La source MapLibre monte à `maxzoom: 21`. Clic et survol tolèrent 3 px.

## ADR-035 — Carrés par réseau dès le zoom 16, sans filet ; sélection carrée
Complète ADR-034.
- **Zoom de tuile 16** : la grille des carrés a 128 cases de 4 px par tuile, la taille des cellules de
  niveau 16 qu'elle remplace (même échelle à l'écran), mais chaque réseau y a son carré. Au-delà, 64
  cases de 8 px comme avant. Au zoom 16 comme au 17, une case mesure ≈ 3,3 m au sol en France.
- **Plus de filet** : le carré remplit sa case, les réseaux voisins forment un bloc continu (comme les
  cellules). Clic et survol au pixel exact, sans tolérance de 3 px : le centre du curseur montre ce qui
  sera choisi.
- **Sélection** : plus de cercle ; un cadre de 1 px à 1 px du carré, entre deux filets sombres
  (`line-offset` négatif sur la couche `squares` = vers l'extérieur). Lisible sur tout carré voisin.
- Les cellules agrégées s'arrêtent au zoom 15 ; le zoom individuel (SSID) reste un réglage
  (`individual_zoom`, 16 par défaut).

## ADR-036 — Curseur dessiné, logo
- Dessin Pixilart (31 × 31, 8 frames) converti par `scripts/pixil-cursor.mjs` en grilles de caractères
  (`apps/web/src/ui/cursor/frames.ts`, une lettre par couleur, opacité partielle conservée) et en favicon.
  Rendu en SVG (`shape-rendering: crispEdges`) : net à toute densité d'écran, rien à agrandir.
  Couleurs = tokens `--color-cursor-a` (gris, opaque), `--color-cursor-b` (vert, 70 % d'opacité :
  on voit la carte au travers).
- Remplace le curseur système partout (souris seulement, `hover: hover` et `pointer: fine`) : une image
  qui suit la souris, affichée à 2 px CSS par pixel (62 px), point visé au milieu du pixel central (15, 15). Rejeté : curseur CSS `url()` (pas
  d'animation, changement d'image irrégulier).
- États : pointer (3), hover (1, élément cliquable ou réseau/cellule sous le point visé, signalé par la
  carte via `data-cursor`), clic (2, bouton enfoncé sur un hover), maintien (5, bouton enfoncé ailleurs
  ou glissé de plus de 4 px), saisie (8, champ de texte). Transitions = plus court chemin dans le graphe
  des frames voisines (3–4, 4–1, 4–6, 6–7, 7–8, 1–6, 4–5, bascules 1–2 et 3–5) : il redonne chaque
  animation dessinée (3,4,1 ; 3,4,6,7,8 ; 1,6,7,8 ; 5,4,1…) et leurs inverses, et une animation
  interrompue repart de la frame affichée. 60 ms par frame ; aucune avec `prefers-reduced-motion`.
- **Seule ombre du site** (exception à « pas d'ombre ») : `--drop-shadow-cursor`, très faible et floue,
  pour sentir que le curseur flotte au-dessus de la page. Ne pas en faire un précédent.
- Logo : la frame 7, dans l'en-tête et l'écran de connexion ; favicon : la même sur le fond du site
  (`--color-bg`).

## ADR-037 — Recherche à plusieurs termes, exclusion, expressions régulières
- Champs SSID et BSSID : `+` (ou Entrée) ajoute un terme à afficher, `−` un terme à cacher ; étiquettes
  supprimables sous le champ. Un réseau passe s'il correspond à **l'un** des termes à afficher (tous
  s'il n'y en a pas) et à **aucun** terme caché. 12 termes de 64 caractères au plus par champ.
- Bascule `*` par champ : mode texte (défaut) ou expressions régulières. Texte : `*` = `.*`, `?` = `.`,
  le reste échappé ; avec joker, motif ancré (`^…$`) ; sans joker, SSID « contient », BSSID « commence
  par » (tirets → deux-points, minuscules). Mode regex : le terme tel quel, non ancré.
- Tout devient un motif PostgreSQL appliqué par `~*` côté SQL (`termPattern`, `packages/shared/src/search.ts`).
  URL de la carte : listes JSON (`ssid`, `ssidRe`…), l'ancienne forme texte reste acceptée. Paramètres
  de tuile : motifs séparés par `\n` dans `ssid`/`xssid`/`bssid`/`xbssid`. Un motif invalide est refusé
  côté client (`regexError`) et ignoré côté SQL (`regex_list` attrape `invalid_regular_expression`) :
  une erreur de saisie ne casse jamais une tuile.
- Rejeté : syntaxe glob côté SQL (`LIKE`) — pas d'alternative ni de classe de caractères ; regex
  JavaScript côté client — les tuiles sont filtrées par Martin.
- Bascules (filtres) : bleu `--color-toggle-on` activé, bleu marine `--color-toggle-off` désactivé.

## ADR-038 — Nature probable, opérateur, constructeur déduit
- **Même appareil** (`mac_same_device`) : octets 2 à 5 égaux, dernier octet à ±16, même premier octet
  sauf si l'une des adresses est locale (une box dérive ses BSSID virtuels en levant le bit local), et
  à moins de 600 unités Web-Mercator. Index sur `mac_device_key(bssid)`.
- **Constructeur d'une adresse locale** (`vendor_guess`) : OUI d'un voisin universel du même appareil
  (`sibling`), sinon OUI de l'adresse au bit local effacé (`cleared`, ex. Freebox `3A:` → `38:`). Les
  adresses vraiment aléatoires restent inconnues. Corrige « Adresse locale (aléatoire) » sur les box.
- **Opérateur** (Orange, Free, SFR, Bouygues) : SSID d'usine, puis SSID d'un voisin du même appareil,
  puis constructeur propre à un opérateur en France (FREEBOX SAS, SFR/Altice, AirTies…). Les
  constructeurs multi-opérateurs (Sagemcom, Arcadyan) ne suffisent pas. Source gardée (`operator_src`).
- **Nature probable** (`device_class`, 14 valeurs, `DEVICE_CLASSES`) : nom, hotspot commercial, EAP,
  opérateur, constructeur, SSID d'usine, sinon indéterminé. Un SSID masqué rattaché à un réseau nommé
  (`parent_bssid`) prend une nature dérivée de celle du parent (box → « réseau caché de box »).
- Calcul en SQL (`classify_networks(bssids)`), à chaque recalcul et sur tout le parc quand le registre
  OUI change ; filtre `cls` de la carte, onglet « Classement / Opérateurs » des statistiques.
- Limite : GhostESP v2.2 écrit `[WPA2-PSK]` même pour eduroam ; la nature « Entreprise » s'appuie
  donc sur le SSID et le matériel (Cisco, HPE/Aruba, Ruckus…), pas sur l'AuthMode.

## ADR-039 — Chiffrement en 6 niveaux, aux couleurs de la carte
- Les statistiques de chiffrement utilisent les **niveaux de sécurité** de la carte (WPA3, WPA2-Enterprise
  ou transition, WPA2-PSK, WPA/TKIP, WEP, ouvert, inconnu) et leurs couleurs (palette `security`) :
  ce qu'on lit dans un graphique correspond à ce que montre la coloration. Fin des catégories
  « wpa2 » et « none ».
- Anneau « Robustesse » à côté (niveau abaissé par WPS/TKIP), c'est elle que colore la carte.
- Filtre `sec` de la carte : niveaux joints par des virgules (`u` = inconnu, `none` = rien) ; il ne
  s'applique qu'au Wi-Fi.

## ADR-040 — SSID masqués, BLE, visibilité d'un import
- `<hidden>` (GhostESP), `<hidden ssid>`, `[hidden]`, `(hidden)` = SSID vide : `cleanSsid` à l'import,
  `is_hidden_ssid_marker` dans la migration 0017 pour l'existant. Le dernier vrai SSID observé l'emporte.
- BLE : pas de type d'adresse MAC (le bit U/L n'a pas ce sens en Bluetooth : `mac_kind` NULL), sécurité
  et robustesse « sans objet », nom « sans nom annoncé ». Onglet Bluetooth des statistiques.
- Import masqué (`source_file.map_visible`) : ses réseaux qui ne sont vus dans **aucun** autre fichier
  visible sont marqués `network.map_hidden` et sortent des tuiles (`map_filter_match`) et de la grille
  pré-agrégée ; `set_file_visibility` met à jour la grille puis `bump_data_version()`. Les
  statistiques comptent toujours tout.

## ADR-041 — Palette configurable
- `app_setting` clé `palette` : seules les couleurs modifiées sont stockées (`paletteOverrideSchema`),
  fusionnées avec `DEFAULT_PALETTE` (`resolvePalette`). `GET/PUT /api/settings/palette`.
- Couvre les colorations (densité de scans, de réseaux, signal, QoS, canal par bande, sécurité,
  inconnu), les routes (une couleur par fond ; les autres routes en sont des nuances mêlées au fond) et
  les statistiques (barres, cumul, classement, catégories, autres, MAC universelle/locale).
- Les paliers des dégradés restent fixes : seules les couleurs changent. Les tokens d'interface
  (`theme.css`) ne sont pas concernés.

## ADR-042 — Page Aide
- `/help` : chiffrements et leurs faiblesses, attaques communes (WPS, désauthentification, faux point
  d'accès, FragAttacks, sondes), robustesse, SSID masqués et par défaut, nature probable, opérateurs,
  constructeurs et adresses locales, bandes et canaux, BLE, recherche et expressions régulières avec un
  testeur qui applique le même `termPattern` que la carte. Rappel du cadre légal (art. 323-1 et s.
  du Code pénal) : les attaques sont décrites pour évaluer un risque.

## ADR-043 — Durcissement HTTP, sauvegardes
- **Une seule origine en prod** : l'API sert le front construit quand `WEB_DIST_DIR` est défini
  (`apps/web/dist`) ; `/assets/*` (fichiers à empreinte) en cache un an, un asset absent reste un 404 ;
  toute autre route renvoie `index.html` (`no-store`). Le front ne contient aucune donnée : public,
  comme la page de connexion. En dev, Vite sert le front sans CSP.
- **CSP** (`apps/api/src/security.ts`) : `default-src 'self'`, `script-src 'self'` (ni inline ni `eval`),
  `connect-src 'self'` + l'origine du fond (`BASEMAP_URL`, OpenFreeMap), `worker-src 'self' blob:`,
  `img-src 'self' data: blob:`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`.
  `style-src 'self' 'nonce-…'` : les balises `<style>` créées à l'exécution (Select Radix, verrou de
  défilement de `react-remove-scroll`) portent le nonce de la page. Vite écrit `nonce="MWD_CSP_NONCE"`
  (`html.cspNonce`), l'API le remplace à chaque page par le nonce de `secureHeaders` ; le front le lit
  dans `<meta property="csp-nonce">` (`get-nonce`, prop `nonce` du Select). Seule concession :
  `style-src-attr 'unsafe-inline'`, pour les attributs `style` du HTML des infobulles ECharts.
  Zod en `jitless` dans le navigateur (sinon sa sonde `new Function` est signalée). Vérifié dans
  Chromium sur toutes les pages et interactions : aucune violation.
- Autres en-têtes : `Permissions-Policy` (caméra, micro, géolocalisation, USB, Bluetooth… fermés),
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, COOP/CORP `same-origin`, `nosniff`, HSTS,
  `X-Robots-Tag: noindex`.
- **Écritures same-origin** : POST/PUT/PATCH/DELETE refusés (403) si `Sec-Fetch-Site` vaut
  `cross-site` ou `same-site`, connexion comprise ; complète le cookie `SameSite=Strict`. Les clients
  sans cet en-tête (curl, scripts) passent : ils n'ont pas le cookie d'autrui. Rejeté : jeton CSRF
  (inutile avec des corps JSON, qui exigent un préflight CORS jamais accordé).
- **Limites** : corps JSON ≤ 64 Kio sur l'API (413), l'envoi de fichiers garde `UPLOAD_MAX_MB` et la
  décompression bornée ; tuile Martin abandonnée après `TILE_TIMEOUT_MS` (30 s, 504) ; recherche
  bornée à 12 termes de 64 caractères (ADR-037).
- **Coque** en `h-dvh` : chaque page défile dans son conteneur (`main`, panneau de la carte), jamais
  le document ; le panneau est `relative` pour contenir ses éléments `sr-only`.
- **Sauvegardes** : `pnpm mwd backup` = `pg_dump -Fc` de la base de dev vers `backups/` (ignoré par
  Git, `BACKUP_DIR` pour un autre dossier) ; `pnpm mwd restore <fichier>` arrête les serveurs de dev et
  Martin, recrée la base puis `pg_restore --no-owner --exit-on-error`. `--into <base>` restaure à côté
  pour vérifier une sauvegarde sans toucher à la base de dev. Vérifié : comptes, grille, classement,
  réglages, migrations et tuiles identiques après restauration. Base seule : les CSV d'origine
  (`uploads/`) ne sont pas nécessaires une fois importés.
- **e2e** sur la pile de dev : `globalSetup`/`globalTeardown` suppriment tout import `e2e-*`, même
  après un échec ; aucun réglage n'est enregistré par les tests.
