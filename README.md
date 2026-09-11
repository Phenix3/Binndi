# AfroDocs

Générateur de documents administratifs piloté par l'IA, pensé pour les pays d'Afrique centrale, de l'Ouest, de l'Est, du Nord et australe.

**AfroDocs** permet de créer des lettres de motivation, demandes d'emploi, demandes de congé, bourses, réclamations, attestations, etc. — rédigés, adaptés au pays ciblé puis relus par une **chaîne d'agents IA spécialisés et configurables**.

## Fonctionnalités

- **Types de documents dynamiques** : les administrateurs ajoutent/modifient des types de documents (champs de formulaire, prompt système, agents assignés, coût en crédits) sans toucher au code.
- **Agents IA configurables** : rédacteur, adaptateur régional, correcteur — modèle, température, tokens max et fournisseur par agent.
- **Fournisseurs IA flexibles** : tout modèle compatible **OpenAI** (OpenAI, DeepSeek, Groq, Mistral, Ollama…) et **Anthropic** (Claude).
- **45 pays, 5 régions** : les formules de politesse et conventions administratives sont adaptées au pays et à la région sélectionnés.
- **Modification itérative (harness verrouillé)** : demande de modifications à l'IA dans un périmètre contrôlé, refus journalisés et sanctions progressives automatiques.
- **Conformité documentaire** : variants de formats institutionnels par type × pays × institution, validation avec score, auto-correction ciblée et badge de conformité.
- **Cycle de vie documentaire** : délivrance avec expiration (90 j par défaut), renouvellement, archivage, versionnage et restauration.
- **Boucle d'acceptation** : sondage post-livraison (accepté / refusé + motif), taux d'acceptation, relance e-mail automatique et enrichissement des formats depuis les rejets.
- **Paiement réel K-PAY** : mobile money (Orange, MTN, Airtel, M-Pesa…) + cartes dans 12 pays via un agrégateur, webhooks signés, mode sandbox/live.
- **Partage WhatsApp + PWA installable** : partage direct du document, installation sur mobile.
- **Exports** : Markdown, HTML, **Word (.docx)** et **PDF** print-ready, mise en page configurable.
- **Espace administrateur complet** : vue d'ensemble, utilisateurs, types de documents, agents, fournisseurs IA, packs, paiements, formats institutionnels, audit, paramètres.
- **Sécurité & RGPD** : rate limiting, cookies HttpOnly, chiffrement AES-256-GCM des secrets, audit logging structuré (pino), export/suppression des données personnelles.

## Architecture

```
backend/   API Express + TypeScript + SQLite (better-sqlite3)
frontend/  SPA React + Vite + TypeScript + Tailwind CSS (PWA)
```

## Démarrage rapide

### Prérequis

- Node.js ≥ 18 (20 recommandé)
- npm

### Installation

```bash
npm run install:all
```

### Configuration

Le backend lit un fichier `backend/.env` (voir `backend/.env.example`, documenté) — toutes les variables sont optionnelles en développement :

| Variable | Défaut | Description |
|---|---|---|
| `NODE_ENV` | `development` | Active la validation des secrets au démarrage en `production` |
| `PORT` | `3001` | Port de l'API |
| `HOST` | `0.0.0.0` | Adresse d'écoute |
| `DB_PATH` | `backend/data/afrodocs.db` | Chemin de la base SQLite |
| `JWT_SECRET` | valeur de dev | Secret JWT (**obligatoire** en production, `openssl rand -hex 32`) |
| `JWT_EXPIRES_IN` | `7d` | Durée de validité des jetons |
| `FRONTEND_ORIGIN` | `*` | Origines CORS autorisées (à restreindre en production) |
| `ADMIN_EMAIL` | `admin@afrodocs.africa` | Compte admin créé au premier démarrage |
| `ADMIN_PASSWORD` | `Admin@2026!` | Mot de passe admin initial (à changer) |
| `DATA_ENCRYPTION_KEY` | — (dev sans chiffrement) | Clé hex 32 octets : chiffrement AES-256-GCM des secrets en base |

> Les **clés API** des fournisseurs IA ne se configurent pas par variables d'environnement : elles sont saisies dans l'espace administrateur (Fournisseurs IA) et stockées en base (chiffrées si `DATA_ENCRYPTION_KEY` est définie).

### Lancement (développement)

```bash
npm run dev
```

- Frontend : http://localhost:5173
- API : http://localhost:3001 — health check : `GET /api/health`

### Production

```bash
npm run build
npm start
```

En `NODE_ENV=production`, la validation au démarrage **refuse de lancer** (exit 1) si `JWT_SECRET` est absent ou égal à la valeur de développement, et alerte si `ADMIN_PASSWORD` / `FRONTEND_ORIGIN` sont restés par défaut.

Le kit de déploiement VPS (systemd, Nginx/Caddy, script de sauvegarde, checklist post-déploiement) est dans [`deploy/`](deploy/).

## CI

`.github/workflows/ci.yml` exécute à chaque push/PR : typecheck backend + frontend, les **9 suites de vérification** (voir ci-dessous) sur une base SQLite jetable, et les builds backend + frontend.

## Vérifications

Le projet n'utilise pas de framework de test : chaque domaine critique possède une **suite de vérification** autonome (fonctions pures + base SQLite temporaire, sans clé IA ni SMTP), qui échoue avec un code de sortie non nul :

```bash
cd backend
npx tsx scripts/verifyReworkHarness.ts   # 23 — harness de modification, sanctions, e-mails
npx tsx scripts/verifyConformity.ts      # 40 — validation de conformité documentaire
npx tsx scripts/verifyLifecycle.ts       # 35 — cycle de vie, versions, expiration
npx tsx scripts/verifyAcceptance.ts      # 42 — boucle d'acceptation, verdicts
npx tsx scripts/verifyEnrichment.ts      # 43 — enrichissement des formats
npx tsx scripts/verifyReminder.ts        # 28 — relance du sondage par e-mail
npx tsx scripts/verifyPayment.ts         # 32 — paiements K-PAY, webhooks signés
npx tsx scripts/verifySecurity.ts        # 20 — chiffrement, débit atomique, RGPD
npx tsx scripts/verifyTemplateExports.ts # 10 — mise en page, exports PDF/DOCX
```

## Compte administrateur par défaut

Au premier lancement, un administrateur est créé :

- **E-mail** : `admin@afrodocs.africa`
- **Mot de passe** : `Admin@2026!`

Changez immédiatement ce mot de passe depuis l'espace administrateur → Utilisateurs (et `ADMIN_PASSWORD` / `ADMIN_EMAIL` en production — la validation au démarrage alerte sinon).

## Configuration initiale de l'IA

1. Connectez-vous en admin → **Fournisseurs IA**.
2. Ajoutez ou modifiez un fournisseur :
   - **OpenAI-compatible** : renseignez la Base URL (ex. `https://api.openai.com/v1`, `https://api.deepseek.com/v1`) et la clé API.
   - **Anthropic** : renseignez la clé API (ex. `sk-ant-…`).
3. Activez le fournisseur et choisissez le modèle par défaut.
4. Vérifiez **Paramètres** → « Fournisseur par défaut » et « Agent rédacteur/correcteur ».
5. Les agents et types de documents préchargés sont déjà liés entre eux.

## Paiement (K-PAY)

1. Admin → **Paramètres** → Paiement K-PAY : activez, choisissez le mode **sandbox** pour tester.
2. Renseignez les identifiants API (clé, utilisateur, mot de passe, retailer) et le **secret webhook** (les webhooks non signés sont rejetés).
3. Testez un achat de pack depuis la page Tarifs (modal de sélection opérateur + numéro, polling du statut).
4. Passez en `live` après validation end-to-end.

## API (aperçu)

| Méthode | Route | Description |
|---|---|---|
| `POST` | `/api/auth/register` | Inscription |
| `POST` | `/api/auth/login` | Connexion |
| `GET` | `/api/auth/me` | Profil + solde |
| `GET` | `/api/document-types` | Types de documents actifs |
| `GET` | `/api/regions` / `/api/countries` | Catalogue géographique |
| `POST` | `/api/documents` | Créer un brouillon |
| `POST` | `/api/documents/:id/generate` | Générer (consomme des crédits) |
| `POST` | `/api/documents/:id/rework` | Modifier via le harness (consomme des crédits) |
| `POST` | `/api/documents/:id/deliver` | Délivrer (avec expiration) |
| `POST` | `/api/documents/:id/feedback` | Verdict d'acceptation post-livraison |
| `GET` | `/api/documents/:id/export?format=markdown\|html\|docx\|pdf` | Exporter |
| `POST` | `/api/payments/initiate` | Initier un paiement K-PAY |
| `POST` | `/api/payments/webhook/kpay` | Webhook K-PAY (signature HMAC obligatoire) |
| `GET` | `/api/user/export` / `DELETE /api/user/account` | RGPD : export / suppression du compte |
| `/api/admin/*` | — | Administration (réservé admin) |

## Sécurité

- Mots de passe hachés (bcrypt), JWT en **cookie HttpOnly**, rôles, rate limiting (global, login, register, admin, paiements).
- Les clés API des fournisseurs ne sont jamais renvoyées par l'API (uniquement un indicateur `has_key`) ; les secrets en base sont chiffrés (AES-256-GCM, `DATA_ENCRYPTION_KEY`).
- Les documents sont privés : un utilisateur ne voit que les siens ; rendu Markdown sécurisé côté client (aucun HTML brut).
- Webhooks K-PAY signés (HMAC-SHA256) et idempotents ; débit de crédits atomique (transaction SQLite).
- Journal d'audit structuré (pino), rétention automatique, endpoints RGPD (export / suppression).

## Licence

© 2026 AfroDocs — Tous droits réservés.
