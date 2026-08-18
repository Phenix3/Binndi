# PLAN: Mise en production d'AfroDocs (MVP)

Statut : PRÊT POUR EXÉCUTION · Branche cible : `main` (f5370ad) · Base : repo actuel, aucune infra existante
Contexte : décision produit — mise en production **avant** l'approche C (multi-tenant). La base SQLite est conservée pour le lancement (voir décision D1) ; la migration Postgres est déclenchée par C ou par la cible d'hébergement (scénario 2).

---

## Décisions de revue (prises dans ce plan, réversibles)

| # | Décision | Choix | Alternative |
|---|---|---|---|
| D1 | Base de données au lancement | **SQLite** (fichier + WAL + backups nightly) — le refactor async ne se paie pas pour un MVP mono-instance | Postgres dès le jour 1 (uniquement si cible serverless, D2) |
| D2 | Cible d'hébergement | **VPS** (OVH/Scaleway/DigitalOcean) ou PaaS à disque persistant — fichiers et SQLite survivent | Serverless / FS éphémère → Postgres obligatoire (coût : refactor async complet, hors périmètre immédiat) |
| D3 | Env & secrets | Ajouter **`dotenv`** + **`.env.example`** versionné (ignoré dans `.gitignore`, déjà le cas) ; **validation au démarrage** : `JWT_SECRET` ≠ valeur de dev, `ADMIN_PASSWORD` ≠ défaut, `FRONTEND_ORIGIN` ≠ `*` en prod | Env injecté uniquement par le service manager (fragile, pas de check) |
| D4 | Frontend en prod | **Même origine** : Nginx sert `frontend/dist` et proxie `/api` → backend:3001 (le frontend utilise des chemins relatifs `/api/*`, aucun `VITE_API_URL` à introduire) | CORS cross-origin + `VITE_API_URL` (surface, pas nécessaire) |
| D5 | Service manager | **systemd** (unit `afrodocs-api`) ou PM2 — restart on failure, logs journald | `nohup` (rejeté : pas de restart) |
| D6 | TLS | **Caddy** (auto-HTTPS Let's Encrypt, le plus simple) ou Nginx + certbot | — |
| D7 | CI | GitHub Actions : typecheck backend + frontend, **toutes les suites `verify*`** (elles tournent sur la vraie base fichier — aucune config serveur), build backend + frontend | Aucun CI (rejeté) |
| D8 | Sauvegardes | Cron nightly : `sqlite3 .backup` après `PRAGMA wal_checkpoint(TRUNCATE)` → copie chiffrée hors serveur (S3/Scaleway Object Storage/B2) + rétention 14 j | Copie brute du fichier (risque WAL incohérent) |
| D9 | E-mail | **SMTP réel configuré** (relance B4, blocage, avertissements, réactivation — sinon tout est loggé en console et les flux métier sont muets) | SMTP plus tard (rejeté : les relances du sondage sont un argument de lancement) |
| D10 | Durcissement | `helmet` (déjà actif) + **rate limiting** (`express-rate-limit` : auth + API) + CORS restreint par env + limite body existante (2 mb) | Rien (rejeté : exposition publique) |

---

## État du repo (faits relevés — à corriger dans ce plan)

| Point | État actuel | Action |
|---|---|---|
| Remote git | **aucun** | créer le remote + pousser `main` |
| `.env.example` | **absent** (`.gitignore` prévoit `!.env.example`) | créer |
| `dotenv` | **absent** du backend | ajouter + charger dans `config.ts` |
| Secrets par défaut | `JWT_SECRET` dev, `Admin@2026!`, CORS `*` | validation au démarrage (D3) |
| Rate limiting | **absent** | ajouter (D10) |
| `better-sqlite3` | module natif (ABI Node) | compiler sur la cible ou prébuilds compatibles (Node LTS ≥ 18/20) |
| Backend prod | `npm run build` → `dist/`, `node dist/index.js` | rien à changer |
| Frontend prod | `vite build` → `dist/`, chemins relatifs `/api/*` | servir via Nginx + proxy `/api` (D4) |
| Health check | `GET /api/health` existe | l'utiliser pour le probe systemd/CI |
| DB versionnée | `.gitignore` exclut `backend/data/*.db*` | rien à faire |
| README | « Projet de démonstration » + env vars partielles | mettre à jour (scénario choisi, checklist post-deploy) |
| Tests | 6 suites `verify*` (acceptance, lifecycle, conformity, enrichment, reminder, harness) | branchées en CI (D7) |

---

## Milestones

### M0 — Fondations git + CI (30 min)

1. Créer le remote (GitHub/GitLab) et pousser `main`.
2. **`.github/workflows/ci.yml`** : `npm ci` racine (`install:all`), puis :
   - `npm --prefix backend run typecheck` + toutes les suites `npx tsx scripts/verify*.ts` ;
   - `npm --prefix frontend run lint` ;
   - `npm run build` (backend + frontend).
   - Note : les suites ouvrent la vraie base fichier — s'assurer que le job CI a un filesystem en écriture (standard) ; aucun service externe requis.
3. Vérification : pipeline vert sur le commit initial.

### M1 — Secrets, config et validation (backend)

> **Statut : ✅ implémenté** — `backend/.env.example`, dotenv chargé depuis `backend/.env` (chemin explicite, indépendant du cwd), `config.nodeEnv`, `assertSafeConfig()` appelée avant `seed()` (exit 1 sur JWT_SECRET de dev / PORT invalide, alerte sur CORS « * » et admin de dev).

Fichiers : `backend/package.json`, `backend/src/config.ts`, `backend/.env.example` (NOUVEAU), `backend/src/index.ts`

1. Ajouter **`dotenv`** ; `config.ts` charge `.env` (`import 'dotenv/config'` en premier).
2. Créer **`.env.example`** documenté : `PORT`, `HOST`, `DB_PATH`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `FRONTEND_ORIGIN`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `NODE_ENV`.
3. **Validation au démarrage** (`index.ts`, avant `listen`) :
   - `NODE_ENV === 'production'` ⇒ `JWT_SECRET` ≠ `afrodocs-dev-secret-…` (sinon **exit 1**) ;
   - idem `ADMIN_PASSWORD` ≠ `Admin@2026!` et `FRONTEND_ORIGIN` ≠ `*` (log d'alerte ou exit selon la politique retenue — recommandation : exit 1 pour JWT, alerte pour CORS/admin) ;
   - refuser `NODE_ENV=production` avec `PORT` inconnu.
4. Vérification : `npm --prefix backend run typecheck` + démarrage avec env minimal (échec attendu sans JWT secret) et complet.

### M2 — Backend : build natif + service manager (VPS) ou plateforme (PaaS)

1. **VPS** :
   - Node **LTS** (≥ 20) + `npm ci --prefix backend` (better-sqlite3 se compile ou prend les prébuilds selon l'ABI) ;
   - `npm --prefix backend run build` puis `node dist/index.js` ;
   - **unit systemd** `afrodocs-api.service` : `EnvironmentFile=/etc/afrodocs/.env`, `Restart=always`, `User=afrodocs`, `WorkingDirectory=/opt/afrodocs`, `ExecStart=/usr/bin/node dist/index.js` ;
   - health probe : `curl http://127.0.0.1:3001/api/health`.
2. **PaaS à disque persistant** (Render/Railway/Fly volume) : définir `DB_PATH` sur le volume persistant, commande de démarrage `npm --prefix backend run build && node backend/dist/index.js` (ou script racine), health check sur `/api/health`.
3. Vérification : `GET /api/health` répond depuis le service, `systemctl status` OK, restart automatique testé (`kill -9`).

### M3 — Frontend : build + même origine (Nginx/Caddy)

1. `npm --prefix frontend run build` → `frontend/dist`.
2. **Nginx** (ou Caddy) :
   - `root /opt/afrodocs/frontend/dist`, `try_files $uri /index.html` (SPA) ;
   - `location /api { proxy_pass http://127.0.0.1:3001; }` (chemins relatifs du frontend — aucune config CORS nécessaire en même origine) ;
   - gzip, cache des assets `dist/assets/*` (immutables).
3. Domaine + **TLS** (D6) : Caddy auto-HTTPS ou certbot ; le `vite.config.ts` référence déjà `allowedHosts: ['.monkeycode-ai.live']` pour dev/preview — à aligner sur le domaine final.
4. Vérification : navigation SPA (pas de 404 sur refresh), login, génération de document réelle avec le fournisseur IA configuré.

### M4 — E-mail réel (SMTP) + flux B4

1. Configurer SMTP dans Admin → Paramètres → E-mail (hôte, port, user, pass, from, `mail_enabled`) ; **e-mail de test** via le bouton existant.
2. Vérifier les flux qui dépendent du mail : relance du sondage (`sweepAcceptanceReminders` — au démarrage + 30 min), avertissement/blocage/réactivation (harness), alertes admin (grâces).
3. Vérification : un e-mail de relance reçu réellement (fixture : remise sans verdict vieille de 7 j, `[acceptance] 1 relance(s) envoyée(s)` dans les logs, plus aucun `[mail:dev]` en prod).

### M5 — Sauvegardes, logs et monitoring

1. **Script `scripts/backup.sh`** (ou cron systemd) :
   - `sqlite3 backend/data/afrodocs.db "PRAGMA wal_checkpoint(TRUNCATE);"` ;
   - `sqlite3 backend/data/afrodocs.db ".backup '/tmp/afrodocs-$(date +%F).db'"` ;
   - copie chiffrée (rclone/S3) vers un stockage externe, rétention 14 j ;
   - test de restauration mensuel (charge dans une instance de contrôle).
2. Logs : journald (systemd) ou plateforme ; rotation activée ; `[acceptance]`, `[conformity]`, `[mail]`, `[notifications]` suffisent au diagnostic.
3. Uptime : probe externe sur `/api/health` (UptimeRobot ou équivalent).
4. Vérification : un backup produit, restauration testée sur un autre chemin `DB_PATH`.

### M6 — Durcissement + checklist post-deploy

1. **Rate limiting** (`express-rate-limit`) : fenêtre sur `/api/auth/*` (login/register, ex. 10/min/IP) et API générale (ex. 300/min/IP) ; 429 avec `{ error }` en français.
2. `FRONTEND_ORIGIN` restreint aux origines réelles (même si même-origin, pour les cas cross-origin) ; `helmet` conservé.
3. **Checklist post-deploy (15 min)** :
   - toutes les suites `verify*` passent sur la machine ;
   - `JWT_SECRET`/`ADMIN_PASSWORD` changés, `NODE_ENV=production`, validation au boot OK ;
   - SMTP : e-mail de test reçu ; un flux réel vérifié ;
   - backup nocturne produit, restauration testée ;
   - HTTPS valide, refresh SPA OK, génération IA réelle OK ;
   - compte admin par défaut renommé/changé, `README.md` mis à jour (retirer « démonstration »).
4. Vérification : checklist cochée, alertes monitoring actives.

---

## Scénario 2 — Cible serverless / FS éphémère (si imposé par la plateforme)

Si la cible ne garantit pas un filesystem persistant (fonctions, conteneurs éphémères), SQLite est impossible : ce plan devient un préalable **Postgres**.

- **Coût réel** : refactor de la couche données (API synchrone `better-sqlite3` → `pg` async) — tous les services (acceptance, enrichment, lifecycle, conformity, notifications, sanctions), les routes avec SQL brut, `db.transaction()`, `datetime('now')` → `now()`/`CURRENT_TIMESTAMP`, `last_insert_rowid()` → `RETURNING`, upserts `ON CONFLICT`, migrations `PRAGMA table_info` → outil dédié.
- **Recommandation** : sauf contrainte forte, choisir VPS/PaaS à disque (scénario 1) pour lancer vite ; sinon, traiter Postgres comme **M0 bis** d'un plan séparé (décision D1 inversée) et préférer **PostgreSQL** (RLS pour le futur multi-tenant C, JSONB) plutôt que MySQL.

---

## Registre d'erreurs (Section 2)

| Codepath | Erreur | Rescue | Impact |
|---|---|---|---|
| Boot prod | Secret dev détecté | Exit 1 (D3) | Aucune exposition |
| better-sqlite3 | ABI Node incompatible | Recompiler (`npm rebuild better-sqlite3`), Node LTS aligné | Démarrage impossible → corrigé avant go |
| SPA | Refresh sur route → 404 | `try_files $uri /index.html` (M3) | Correction immédiate |
| SMTP | Envoi KO | Repli console + retry du balayage (B4) ; alerte | Flux e-mail muet mais non bloquant |
| Backup | Échec rclone | Cron + alerte, backup local conservé | Rétention compromise |
| API | Flood | Rate limiting 429 (M6) | Protection minimale |

## Modes de défaillance (registre)

| Codepath | Failure | Rescued? | Test? |
|---|---|---|---|
| Restart serveur | Crash process | Oui (systemd Restart=always) | kill -9 → up |
| Perte du fichier DB | Suppression du volume | Oui (backups nightly, rétention 14 j) | Restauration testée |
| E-mail en panne | SMTP KO | Oui (repli console + retry) | E-mail de test |
| Secrets leakés | .env commité | Oui (`.gitignore` + `.env.example` seul versionné) | Scan du repo |

## Tests — ambition (CI, D7)

- **Toutes les suites** : `verifyAcceptance` (42), `verifyEnrichment` (43), `verifyLifecycle` (35), `verifyConformity` (40), `verifyReminder` (28), `verifyReworkHarness` (23) — aucune clé IA, aucune base serveur : elles tournent telles quelles en CI.
- **Smoke post-deploy** : health, login admin, génération réelle, une relance e-mail, un backup restauré.
- **Rollback** : déployer le build précédent (systemd : ancien `dist/` + `npm ci`), la DB fichier reste compatible (migrations additives uniquement).

## Déploiement & rollback

1. M0 → M6 dans l'ordre ; chaque milestone est déployable indépendamment.
2. Le premier déploiement de prod part d'une **base vide** (seed : admin + types + variants de démo) — le jeu de données de dev n'est pas copié en prod.
3. Les migrations `db.ts` sont additives : un rollback de code ne casse pas la base.
4. Post-deploy : checklist M6.6, alerte monitoring, puis activation du **paiement réel** (approche A) comme chantier suivant.

## Hors périmètre (déféré)

- **Paiement réel** (mobile money / Stripe) — prérequis de monétisation, chantier séparé (approche A).
- **Migration Postgres** — déclenchée par l'approche C (multi-tenant) ou une cible serverless imposée.
- **Approche C (portail multi-tenant + API)** — après le lancement.
- **Équipe/org, métriques produit avancées, A/B testing** — après prod.

## Ce qui existe déjà (réutilisé)

- `helmet`, CORS configurable, health check `/api/health`, body limit 2 mb (index.ts).
- Builds propres : `tsc` (backend → `dist/`), `vite build` (frontend → `dist/`).
- Réglages SMTP complets + e-mail de test (Admin → Paramètres).
- 6 suites de tests `verify*` sans dépendance externe.
- `.gitignore` exclut déjà la base, les logs et `.env*`.

## Definition of done (mise en production)

1. Remote git créé, `main` poussé, CI vert (typechecks + 6 suites + builds) ;
2. `.env.example` + `dotenv` + validation des secrets au démarrage en `NODE_ENV=production` ;
3. Backend sous systemd (restart auto) ou PaaS à disque persistant, health OK ;
4. Frontend servi en même origine (Nginx/Caddy), HTTPS valide, SPA sans 404 ;
5. SMTP réel : e-mail de test reçu, relance B4 vérifiée (plus aucun `[mail:dev]`) ;
6. Backups nightly + restauration testée, logs rotatifs, probe externe ;
7. Rate limiting actif, CORS restreint, mot de passe admin changé, README à jour ;
8. Checklist post-deploy cochée et smoke de bout en bout réussi.
