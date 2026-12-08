# Spécification de référence — MakemyWD

> Spécification issue du prompt de lancement (07/12/2026), mise à jour avec les décisions validées.
> Les décisions et leurs raisons sont dans [`DECISIONS.md`](DECISIONS.md) ; l'avancement dans [`PLAN.md`](PLAN.md).
> En cas de conflit entre ce document et `DECISIONS.md`, `DECISIONS.md` fait foi.

Outil personnel de cartographie de wardriving, inspiré de WiGLE.net, privé, mono-utilisateur, alimenté uniquement par mes propres fichiers.
Dépôt : `https://github.com/gloubiboulgaah/makemywd.git`.

---

## 1. Objectif

Une web app qui :
1. importe mes CSV de wardriving (format WiGLE CSV 1.6, produits par GhostESP, Biscuit, l'appli WiGLE…) ;
2. estime la position réelle de chaque réseau à partir de mes observations, comme WiGLE ;
3. affiche ces réseaux sur une carte **identique dans sa représentation à celle de wigle.net** (carrés, coloration, fond « Nightvision ») ;
4. calcule les statistiques de la section « Statistics » de WiGLE (hors tout ce qui concerne d'autres utilisateurs) ;
5. tourne d'abord en local, puis en privé sur mon serveur IONOS via Coolify (Docker).

Contraintes absolues :
- **Aucune donnée perso dans Git** (CSV, base, uploads, tuiles, exports). Voir §10.
- **Privé** : rien n'est envoyé à un service tiers, sauf ce que je liste explicitement (géocodage d'adresse, optionnel).
- **Léger et solide** : aucune dépendance inutile. Justifie chaque dépendance dans `docs/DECISIONS.md`.

---

## 2. Format d'entrée (référence)

Exemple réel GhostESP :

```csv
WigleWifi-1.6,appRelease=GhostESP v2.2.2,model=xiao_esp32c5,release=v2.2.2,device=GhostESP,display=NONE,board=xiao_esp32c5,brand=GhostESP,star=Sol,body=3,subBody=0
MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type
68:a3:78:cd:41:64,freebox_bn34,[WPA2-PSK][ESS],2026-12-07 09:35:04,7,2442,-77,43.618435,3.900278,64,6.5,,,WIFI
```

À gérer :
- **Ligne 1** : pré-en-tête `WigleWifi-1.6,clé=valeur,…`. Ce ne sont pas des colonnes : parse-le en métadonnées de l'appareil source (`appRelease`, `model`, `board`, `brand`, `device`).
- **Ligne 2** : en-tête des colonnes. Mappe les colonnes **par nom**, pas par position.
- `FirstSeen` est en **UTC**.
- `CurrentLatitude` / `CurrentLongitude` = **ma position** au moment de l'observation, **pas** celle du réseau.
- `Type` : `WIFI`, `BLE`, `BT`, et types cellulaires (`GSM`, `LTE`, `WCDMA`, `CDMA`, `NR`). Pour les cellules, `MAC` est un identifiant de cellule, pas une adresse MAC.
- SSID entre guillemets avec virgules, BOM UTF-8, fins de ligne CRLF, lignes tronquées.
- Lignes à rejeter **et compter par motif** : coordonnées absentes, `0,0`, hors bornes, précision GPS au-delà d'un seuil configurable, RSSI aberrant.
- Fichiers `.csv` et `.csv.gz` (l'appli WiGLE exporte en `.gz`).
- Doublons : même fichier (hash SHA-256) refusé. Même observation présente dans deux fichiers (même bssid + horodatage + position) dédoublonnée.
- Volume visé : plusieurs millions d'observations au total, sans ralentir. Le parsing est **en flux** (pas de fichier entier en mémoire) et l'insertion se fait par `COPY`.

---

## 3. Estimation de la position d'un réseau (cœur du projet)

Reproduis la méthode WiGLE, documentée dans leur FAQ :
> La « triangulation » est une moyenne des latitudes et longitudes observées, pondérée par la force du signal au carré (« weighted-centroid trilateration »). WiGLE regroupe d'abord les observations en grappes (clusters), ce qui peut donner plusieurs grappes par réseau. Le point affiché est celui de la « meilleure » grappe.

Implémentation attendue, dans PostGIS (pas en JavaScript) :
1. **Clustering par réseau** : `ST_ClusterDBSCAN` sur les observations d'un même bssid, dans une projection métrique. Le rayon dépend du type (Wi-Fi ≈ 300 m, BLE ≈ 100 m, cellule ≈ 2 km), configurable.
2. **Barycentre pondéré par grappe** : poids `w = max(1, rssi + 100)²`, pour convertir des dBm négatifs en force positive mise au carré, à la manière de WiGLE. Isole la fonction de poids pour pouvoir la changer.
   Puis **estimation par le signal** (Wi-Fi dès 1 observation, BLE/BT dès 4) : modèle d'affaiblissement log-distance avec puissance à 1 m calibrée, a priori de proximité de la trace et **a priori bâtiments** (emprises OpenFreeMap z14, `pnpm data:buildings`, automatique après import). Sans bâtiment autour : moyenne a posteriori ; avec bâtiments : mode a posteriori (bâtiment le plus probable). `geo_sigma` donne la dispersion (voir ADR-029). Les radios d'un même appareil (BSSID de même préfixe, 2,4/5 GHz) partagent une position estimée conjointement, et la précision GPS de chaque mesure est intégrée (ADR-030). Un fichier enregistré immobile peut recevoir une **position fixe** : ses mesures y sont replacées (ADR-031).
3. **Meilleure grappe** : poids total maximal ; en cas d'égalité, la plus récente. Stocke **toutes** les grappes (table dédiée) pour les afficher dans la fiche du réseau, avec un drapeau « réseau probablement déplacé » si plusieurs grappes sont séparées dans le temps.
4. **Recalcul incrémental** : après un import ou une suppression de fichier, ne recalcule **que** les bssid concernés.
5. **QoS (0 à 7)**, comme le champ QoS de WiGLE, basé chez eux sur le nombre d'observations et d'observateurs. Ici je suis seul : construis un score documenté à partir du nombre d'observations, du nombre de sessions et de jours distincts, et de la **couverture angulaire** des observations autour du barycentre (vu d'un seul côté = moins fiable). Teste-le.

Tests obligatoires (Vitest + base de test) : un réseau vu d'un seul côté, vu de tous côtés, déplacé (2 grappes), une seule observation, poids extrêmes.

---

## 4. Pages

Toutes les pages partagent le même gabarit : barre de navigation fine en haut (Accueil · Carte · Statistiques · Import), le contenu dessous.

### 4.1 Carte (`/map`) — la page principale, exigence maximale
Copie le fonctionnement de la carte WiGLE (captures dans `docs/reference/`).

**Représentation des réseaux (non négociable)** :
- Les réseaux sont des **carrés**, jamais des cercles.
- **Zoom faible et moyen** : agrégation en **grille de carrés** alignée sur les pixels de tuile. La taille des cellules est fixe à l'écran et dépend du zoom. Chaque carré porte un comptage et des agrégats (QoS moyen, canal dominant, sécurité la plus fragile et moyenne). On voit alors des « traînées » le long des routes, comme sur la capture Nightvision.
- **Zoom fort** (seuil configurable, ≈ 16) : un **carré par réseau**, à sa position estimée, avec le **SSID en étiquette** (désactivable via « No labels »). WiGLE affiche « Zoom in to see individual SSIDs » : reprends ce comportement.
- Clic sur un carré : fiche du réseau (SSID, BSSID, constructeur OUI, type, sécurité, canal et fréquence, meilleur RSSI, QoS, nombre d'observations et de sessions, première et dernière vue, grappes). Clic sur une cellule agrégée : comptage et liste paginée.
- Tuiles **vectorielles générées par PostGIS** et servies par un serveur de tuiles (voir §5). Pas de GeoJSON géant envoyé au navigateur.

**Coloration** : menu déroulant avec aperçu du dégradé, comme WiGLE (capture 1) :
| Mode | Signification | Dégradé |
|---|---|---|
| `density` | densité de scans (ADR-023 ; densité de réseaux : `networks`) | jaune (très scanné) → orange → rouge → magenta → violet (peu scanné) |
| `QoS` | qualité de l'estimation | rouge (0) → jaune → vert (7) |
| `channel` | canal Wi-Fi | palette catégorielle : bleu clair → orange → rose, regroupée par bande 2,4 / 5 / 6 GHz |
| `security` (**nouveau**) | **fragilité** de la sécurité du réseau | rouge = ouvert → rouge-orangé = WEP → orange = WPA/TKIP → jaune = WPA2-PSK → vert clair = WPA2-Enterprise ou transition WPA2/WPA3 → vert = WPA3-SAE / OWE ; gris = inconnu |

Échelle de sécurité : un module unique et testé qui mappe `AuthMode` (`[WPA2-PSK-CCMP][ESS]`, `[WEP]`, `[ESS]`, `[WPA3-SAE]`, `[RSN-SAE]`, `[OWE]`, `[WPA2-EAP]`…) vers un niveau de 0 à 5. Le même module sert à la carte, aux filtres et aux statistiques.

**Panneau de paramètres** à droite, comme WiGLE (captures 2 et 4) :
- recherche d'adresse ou de lieu (« Find address or place ») : géocodeur configurable, désactivable, avec un avertissement si la requête part vers un service externe ;
- Latitude min–max et Longitude min–max, synchronisées avec la vue et éditables ;
- SSID (recherche partielle) et BSSID (préfixe accepté, par exemple `00:25:DF`) ;
- plage de dates (slider double, de la première à la dernière observation) ;
- cases : *Possible FreeNet* (ouvert sans portail commercial connu), *Possible Commercial Net* (SSID de hotspot commercial : FreeWifi, SFR WiFi FON, _SNCF_WIFI_INOUI…, liste configurable), *No labels*. Remplace *Only discovered by me / others* (inutile ici) par un filtre **Type** : Wi-Fi, BLE ou cellule ;
- Coloring, puis boutons **Filter** et **Set default** (enregistre les préférences) ;
- **View** : `Nightvision` (par défaut) et `Standard` (clair).
- L'état de la carte (centre, zoom, filtres, coloration) est reflété dans l'URL pour pouvoir le mettre en favori.
- Légende de la coloration et note d'aide, comme WiGLE.

**Fond « Nightvision »** : reproduis la capture 2. Fond quasi noir bleuté, routes en **bleu lumineux** (épaisseur selon l'importance), libellés gris clair en capitales espacées, quartiers lisibles. Source : **OpenFreeMap** (tuiles vectorielles OSM, schéma OpenMapTiles, sans clé ni compte), avec nos propres styles `Nightvision` et `Standard`. URL configurable (`BASEMAP_URL`) pour passer plus tard à un extrait local (Planetiler → PMTiles, même schéma, servi par Martin). Voir ADR-002.

### 4.2 Statistiques (`/stats`)
Reprends la section « Statistics » de WiGLE (capture 3) avec ses onglets, **sans rien de lié à d'autres utilisateurs** (pas de Personal, Groups, Users ni classements) :
- **Général** :
  - tableau des chiffres : réseaux Wi-Fi uniques, uniques avec position, observations (« locations ») Wi-Fi, appareils BT/BLE et avec position, cellules et avec position, réseaux à SSID par défaut (nombre et %, avec une liste de motifs configurable : Livebox-XXXX, freebox_, SFR_XXXX, Bbox-, TP-Link_, NETGEAR…), nouveaux réseaux aujourd'hui / avec position / hier, fichiers traités, fichiers importés aujourd'hui, 1 jour et 2 jours avant, fichiers en file d'attente ;
  - *WiFi Networks Over Time* : à la minute (ADR-033) — nouveaux réseaux par minute en barres grises, total cumulé rouge en escalier sur un second axe, chaque jour en bande de fond légendée par son total ; le survol donne la minute exacte, zoom par sélection de plage ou molette jusqu'à la minute, double-clic pour revenir, champ de lissage (moyenne glissante sur N minutes) dans le coin. *WiFi Encryption Over Time* suit le même axe ;
  - *WiFi Encryption Over Time* : aires empilées en %, mêmes interactions ;
  - *Wireless Encryption* : anneau avec légende (WPA3, WPA2, WPA, WEP, inconnu, aucun), en nombres et en %.
- **SSID / Constructeurs** : SSID les plus fréquents, constructeurs les plus fréquents (OUI IEEE importé localement par script).
- **Octet / Canal / Fichier** : distribution des canaux par bande, répartition des premiers octets MAC (adresses randomisées ou locales vs universelles), sources des fichiers (appareil et firmware tirés du pré-en-tête).
- **Géographique** : comptage par pays, région et commune, via des limites administratives chargées dans PostGIS (Natural Earth et/ou découpage administratif français, script de téléchargement).
- **Appareils** (remplace l'onglet *Android*) : répartition par appareil et firmware source.
- **Traitement** : historique des imports, lignes par seconde, lignes rejetées par motif, durée des recalculs.

Mêmes types de graphiques et mêmes couleurs que WiGLE, mais habillés avec notre thème (§6). Le style définitif du site viendra plus tard : tout passe par les tokens.

### 4.3 Import (`/upload`)
- Zone de dépôt **multi-fichiers** (`.csv`, `.csv.gz`), plus un bouton.
- **Une carte par fichier** pendant l'import, avec une **barre de progression** par fichier et des phases visibles : envoi (% réel) → analyse (lignes par seconde, lignes acceptées et rejetées) → recalcul des réseaux → terminé, ou erreur détaillée. Plusieurs fichiers en parallèle, chacun avec sa barre.
- La progression serveur est poussée en temps réel (SSE). Le traitement passe par une **file de tâches persistante** : un redémarrage ne perd rien.
- **Journal des imports** : tableau de tous les fichiers (nom, appareil source, date, nombre d'observations, réseaux nouveaux et mis à jour, rejets par motif, durée), avec une **suppression** confirmée. La suppression retire les observations du fichier et recalcule les réseaux concernés. Ajoute un bouton « recalculer » par fichier.
- Rapport d'import téléchargeable : rejets ligne par ligne, plafonné.

### 4.4 Accueil (`/`)
Mise en page inspirée de la page d'accueil de WiGLE :
- **En haut** : une bande de chiffres clés (réseaux uniques, nouveaux aujourd'hui, observations, part de réseaux ouverts ou fragiles, dernier import).
- **Dessous, sur deux colonnes** : à **gauche (1/3)**, les graphiques en anneau (chiffrement, type Wi-Fi / BLE / cellule, bandes 2,4 / 5 / 6 GHz, top constructeurs) ; à **droite (2/3)**, la **carte** (même composant que `/map`, en version compacte avec un lien « ouvrir en plein écran »).
- **Sous la carte** : les graphiques temporels en longueur (réseaux dans le temps, chiffrement dans le temps).

---

## 5. Stack technique (validée, voir DECISIONS.md)

Vérifie la **dernière version stable** de chaque outil dans sa doc officielle avant de l'installer, sans te fier à ta mémoire. Si tu trouves mieux sur un point, propose-le avec des arguments dans le plan.

| Couche | Choix | Pourquoi |
|---|---|---|
| Monorepo | pnpm workspaces : `apps/web`, `apps/api`, `packages/shared` | types et schémas partagés, un seul lockfile |
| Langage | TypeScript strict partout | — |
| Front | **Vite + React** (SPA), **TanStack Router** (routes typées, état de filtre dans l'URL), **TanStack Query** | pas besoin de SSR pour un outil privé ; bundle minimal |
| Carte | **MapLibre GL JS** (WebGL), fond OpenFreeMap | vectoriel, performant, sans clé |
| Graphiques | **Apache ECharts** en imports modulaires (tree-shaking) | anneaux, aires empilées, double axe, zoom par plage (`dataZoom`) : tout ce que montre WiGLE |
| UI | **Tailwind CSS v4** (tokens via `@theme`) et **Radix UI primitives** uniquement là où c'est utile (Select, Slider, Dialog) | pas de kit UI lourd, accessibilité gratuite |
| API | **Hono** sur Node LTS | léger, rapide, typé |
| Validation | **Zod** (schémas dans `packages/shared`) | front et API alignés |
| Base | **PostgreSQL + PostGIS** | clustering, barycentres, grilles, limites administratives, tuiles |
| ORM / migrations | **Drizzle** (SQL brut pour PostGIS, migrations versionnées) | proche du SQL, sans moteur lourd |
| Tuiles | **Martin** (serveur de tuiles MapLibre, en Rust) : tuiles MVT servies par des **fonctions PostGIS** paramétrées (filtres en `query_params`) **et** basemap PMTiles | une seule brique pour les données et le fond |
| Import | flux `.gz` → parseur CSV en streaming → `COPY` (pg-copy-streams) → recalcul SQL ; file de tâches **pg-boss** (dans Postgres) | rapide, persistant, sans Redis |
| Tests | **Vitest** (unitaires et intégration avec une base de test), **Playwright** (e2e et captures visuelles) | — |
| Qualité | **Biome** (lint et formatage) | un seul outil, rapide |
| Conteneurs | **Docker Compose** : `db` (postgis), `martin`, `api`, `web` (nginx statique en prod) | déploiement direct dans Coolify |

Détails de la carte :
- Fonction PostGIS `networks_tile(z, x, y, query_params json)` qui renvoie un MVT avec deux couches : `cells` (grille agrégée, zoom < seuil) et `networks` (un point par réseau, zoom ≥ seuil). Les filtres (dates, SSID, BSSID, type, drapeaux) passent par `query_params`. Ajoute les index GiST et B-tree nécessaires et **mesure** (`EXPLAIN ANALYZE`) sur un jeu synthétique d'un million de réseaux.
- La grille agrégée : coordonnées alignées sur une grille en Web Mercator dont le pas = taille de tuile / N pixels (`ST_SnapToGrid` ou `ST_SquareGrid`), rendue côté client en **carrés de taille fixe à l'écran**. Choisis la technique (couche `fill` de polygones générés au bon pas, ou couche `symbol` avec une icône carrée SDF colorée par expression) qui donne des carrés **nets, alignés et sans flou** à tous les zooms, et justifie le choix.
- Les colorations sont des expressions MapLibre data-driven sur les attributs des tuiles. Un changement de coloration ne recharge **pas** les tuiles.
- Il existe un dépôt `maplibre/maplibre-agent-skills` (skills pour agents IA autour de MapLibre et Martin) : regarde s'il peut t'aider et installe ce qui est pertinent.

---

## 6. Design

- **Dark mode uniquement.** Une esthétique d'**outil d'analyse** (façon ctOS / console d'investigation) : sobre, dense, fonctionnelle, uniforme.
- **Angles droits partout** (`border-radius: 0`), filets de 1 px, aucune ombre décorative, aucun dégradé décoratif. Pas de grands titres ni de texte décoratif : des libellés courts, des chiffres, des tableaux.
- Typographies : une sans-serif technique pour l'interface (Inter ou IBM Plex Sans) et une **monospace** pour les chiffres, BSSID et coordonnées (JetBrains Mono ou IBM Plex Mono), avec des chiffres tabulaires.
- Palette : fonds quasi noirs bleutés en 3 niveaux (fond, panneau, surbrillance), lignes discrètes, un accent bleu accordé au bleu des routes Nightvision, et les couleurs de données réservées aux dégradés de coloration. Tout passe par des **tokens** (`packages/shared/theme` ou `@theme` Tailwind) : je fournirai plus tard le style définitif du site, qui ne doit modifier **que** les tokens.
- Accessibilité : contraste AA, focus visible, navigation clavier dans le panneau de la carte.
- Utilise la skill de design front (`frontend-design` ou équivalent) si elle est disponible pour la direction visuelle, en respectant ces contraintes.

---

## 7. Sécurité et confidentialité

- Le site sera en ligne sur mon serveur : **authentification obligatoire** (compte unique). Mot de passe haché (argon2id) défini par variable d'environnement, session en cookie `httpOnly` + `Secure` + `SameSite=Strict`, limitation des tentatives. Aucune route API ni tuile accessible sans session (Martin passe derrière l'API ou le reverse proxy avec vérification).
- `robots.txt` en `Disallow: /`, en-têtes `X-Robots-Tag: noindex` et une CSP stricte.
- Limites d'upload (taille, type MIME, décompression bornée pour éviter les bombes gzip).
- Secrets uniquement dans `.env` (jamais commité). Fournis un `.env.example` documenté.

---

## 8. Environnement local

- `docker compose up` lance db, martin (et api et web en dev, ou bien `pnpm dev` à côté, choisis le plus pratique et documente-le).
- Scripts pnpm : `dev`, `build`, `test`, `test:e2e`, `lint`, `typecheck`, `db:migrate`, `db:seed:synthetic`, `data:oui`, `data:admin`.
- `db:seed:synthetic` génère des données **100 % synthétiques** : BSSID aléatoires et trajets simulés dans une zone, avec un pré-en-tête et des cas limites. Les tests et les démos utilisent **uniquement** ces données.

---

## 9. Outillage local

L'outillage de l'assistant de code (instructions, commandes, hooks) reste local et n'est pas versionné.

## 10. Git et données privées

- Remote : `https://github.com/gloubiboulgaah/makemywd.git`. Branche `main` protégée par l'usage : une branche par phase, commits au format `[ADD]`, `[DEL]`, `[FIX]` ou `[UPDATE]` suivi d'une description légère, push de la branche, puis je merge (ou tu merges si je te le demande).
- **`.gitignore` dès le premier commit**, au minimum : `node_modules/`, `dist/`, `.env`, `.env.*` (sauf `.env.example`), `data/`, `uploads/`, `exports/`, `*.csv`, `*.csv.gz`, `*.gz`, `*.pmtiles`, `*.mbtiles`, `*.sqlite`, `*.dump`, `pgdata/`, `docker-volumes/`, `test-results/`, `playwright-report/`, `.DS_Store`. Exception explicite : `!tests/fixtures/**/*.csv`, réservée aux fixtures **synthétiques**.
- Ajoute un **hook pre-commit** (lefthook ou simple-git-hooks, le plus léger) qui bloque tout commit contenant un `.csv`, un `.gz` ou un `.pmtiles` hors `tests/fixtures/`, ou un fichier de plus de 5 Mo.
- Vérifie avec `git status` avant chaque commit qu'aucune donnée perso n'est indexée.

---

## 11. Références visuelles

Je place dans `docs/reference/` :
1. `wigle-coloring-menu.png` : le menu Coloring (density / QoS / channel avec leurs dégradés) ;
2. `wigle-map-nightvision.png` : la carte Nightvision et le panneau de paramètres ;
3. `wigle-stats-general.png` : l'onglet General des statistiques, avec la liste des onglets ;
4. `wigle-map-density.png` : la carte Standard en coloration density.

Sers-t'en comme cibles. À la fin des phases carte, stats et accueil, prends des **captures Playwright** des pages et compare-les à ces références. Liste les écarts et corrige-les.

---

## 12. Phases (avec critères d'acceptation)

0. **Fondations** : monorepo, Docker Compose, Biome, TS strict, `.gitignore` et hook anti-données, outillage local (§9), docs, CI GitHub Actions (lint, typecheck, test). *Fini quand* `pnpm i && docker compose up -d && pnpm dev` affiche une page vide authentifiée et que `pnpm lint`, `typecheck`, `test` et `build` passent.
1. **Données et import** : schéma, migrations, parseur en flux (tests sur tous les cas du §2), file pg-boss, `COPY`, SSE de progression, page `/upload` complète (multi-fichiers, barres, journal, suppression). *Fini quand* 3 fichiers synthétiques importés en parallèle affichent chacun leur progression, et que la suppression d'un fichier remet les compteurs à l'identique.
2. **Estimation** : clustering, barycentres pondérés, meilleure grappe, QoS, recalcul incrémental, OUI. *Fini quand* tous les tests du §3 passent.
3. **Carte** : Martin, fonction de tuiles, fond Nightvision et Standard auto-hébergé, carrés agrégés et individuels, 4 colorations, panneau complet, fiche réseau, état dans l'URL. *Fini quand* la carte est fluide sur 1 M de réseaux synthétiques et que la capture ressemble aux références 2 et 4.
4. **Statistiques** : tous les onglets du §4.2. *Fini quand* chaque chiffre est vérifié par un test SQL sur données synthétiques.
5. **Accueil**. *Fini quand* la mise en page respecte §4.4, sur desktop et en 1280 px.
6. **Durcissement et déploiement** : auth complète, en-têtes, limites, sauvegarde et restauration de la base (script `pg_dump` vers un dossier hors Git), Dockerfiles de prod, guide de déploiement **Coolify** (docker-compose, volumes persistants pour pgdata et data, variables d'environnement, domaine et TLS) dans `docs/DEPLOY.md`.

À chaque fin de phase : lint, typecheck, tests et build verts, `docs/PLAN.md` mis à jour, commit et push de la branche, puis un **récap court** pour moi : ce qui marche, ce qui reste, les décisions prises.

---
