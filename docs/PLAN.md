# Plan de réalisation

Une branche par phase (`phase-N-…`), commits `[ADD]` / `[DEL]` / `[FIX]` / `[UPDATE]` + description légère, push, puis merge dans `main`.
À chaque fin de phase : lint, typecheck, tests et build verts, ce fichier à jour, récap court.

## Phase 0 — Fondations
- [x] `.gitignore`, docs (SPEC, PLAN, DECISIONS, reference)
- [x] Monorepo pnpm (`apps/web`, `apps/api`, `packages/shared`), TS strict, Biome
- [x] Docker Compose (db PostGIS, martin)
- [x] Hook pre-commit anti-données
- [x] Auth (argon2id, session en base) + page vide authentifiée
- [x] CI GitHub Actions (lint, typecheck, test)
- [x] *Fini quand* `pnpm i && docker compose up -d && pnpm dev` affiche une page authentifiée et lint, typecheck, tests et build passent

## Phase 1 — Données et import
- [x] Schéma + migrations
- [x] Parseur en flux (pré-en-tête, colonnes par nom, BOM, CRLF, guillemets, tronqués, rejets par motif, `.gz` borné)
- [x] Staging + `COPY` + dédoublonnage
- [x] File pg-boss persistante, progression SSE (LISTEN/NOTIFY)
- [x] `/upload` : multi-fichiers, barres, journal, suppression, recalculer, rapport de rejets
- [x] `db:seed:synthetic`
- [x] *Fini quand* 3 fichiers en parallèle montrent leur progression et que la suppression remet les compteurs à l'identique

## Phase 2 — Estimation
- [x] DBSCAN par réseau, barycentre pondéré, meilleure grappe, drapeau « déplacé »
- [x] QoS 0–7, recalcul incrémental
- [x] OUI (`data:oui`), limites administratives (`data:admin`)
- [x] Position affinée par le signal (moyenne a posteriori, `geo_sigma`), recalcul de l'existant (ADR-028)
- [x] Position : puissance à 1 m calibrée (Wi-Fi dès 1 observation), a priori bâtiments OpenFreeMap, `pnpm data:buildings` et lecture automatique après import (ADR-029)
- [x] Position : radios d'un même appareil estimées ensemble, précision GPS intégrée (ADR-030)
- [x] Position fixe d'un fichier enregistré immobile (journal d'import, ADR-031)
- [x] Vérifications du GPS : sauts et incohérences avec les réseaux repères écartés (ADR-032)
- [x] *Fini quand* tous les tests SPEC §3 passent

## Phase 3 — Carte
- [x] Martin + `networks_tile` + `grid_cell`, mesure EXPLAIN ANALYZE sur 1 M
- [x] Styles Nightvision / Standard (OpenFreeMap)
- [x] Carrés agrégés et individuels, 4 colorations, panneau, fiche réseau, URL
- [x] Pixels fins à tous les zooms, densité de scans, colorations réseaux / signal / robustesse (ADR-023)
- [x] Un carré par réseau dès le zoom 17, même taille, case libre la plus proche si la sienne est prise (ADR-034)
- [x] Carrés par réseau dès le zoom 16 sans filet, sélection carrée (ADR-035)
- [x] Curseur dessiné animé, logo et favicon (ADR-036)
- [x] Recherche SSID/BSSID à plusieurs termes, exclusion, jokers et expressions régulières (ADR-037)
- [x] Filtres chiffrement (grille de bascules) et nature probable ; fiche : nature, opérateur, constructeur déduit, même appareil (ADR-038)
- [x] Afficher / masquer un import sur la carte (ADR-040)
- [x] *Fini quand* fluide sur 1 M réseaux et proche des captures 2 et 4

## Phase 4 — Statistiques
- [x] Onglets SPEC §4.2, chaque chiffre testé en SQL (ADR-024)
- [x] Séries temporelles à la minute, jours en bandes de fond, survol précis (ADR-033)
- [x] Chiffrement en 6 niveaux aux couleurs de la carte, robustesse (ADR-039)
- [x] Onglets Classement / Opérateurs et Bluetooth (ADR-038, ADR-040)

## Réseaux, aide et paramètres
- [x] SSID `<hidden>` = SSID masqué, BLE sans type d'adresse ni sécurité (ADR-040)
- [x] Nature probable, opérateur, constructeur des adresses locales, réseau parent des masqués (ADR-038)
- [x] Page Aide : chiffrements, attaques, robustesse, classement, constructeurs, bandes, BLE, expressions régulières (ADR-042)
- [x] Page Paramètres : couleurs des colorations, des routes et des statistiques (ADR-041)

## Phase 5 — Accueil
- [x] Mise en page SPEC §4.4, desktop et 1280 px (ADR-025)

## Phase 6 — Durcissement et déploiement
- [x] En-têtes : CSP stricte avec nonce par page, Permissions-Policy, X-Frame-Options, Referrer-Policy ; front construit servi par l'API (ADR-043)
- [x] Limites : écritures cross-site refusées, corps JSON ≤ 64 Kio, délai des tuiles (504) ; envois déjà bornés (taille, type, gzip)
- [x] Sauvegarde et restauration : `pnpm mwd backup`, `pnpm mwd restore <fichier> [--into <base>]` (ADR-043)
- [x] e2e à jour (recherche à termes, chiffrement, œil, aide, paramètres), nettoyage des imports `e2e-*` de la base de dev
- [ ] Dockerfiles prod, `docker-compose.prod.yml`, `docs/DEPLOY.md` (Coolify)
