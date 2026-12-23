# AGENT.md — Guide pour agents IA travaillant sur Binndi

Ce fichier décrit l'architecture, les conventions et les flux de travail du projet **Binndi** (générateur de documents administratifs par IA pour les pays africains). Lisez-le avant toute modification.

## Vue d'ensemble

Binndi permet de générer des documents administratifs (lettres de motivation, demandes de congé, réclamations, attestations…) via une **chaîne d'agents IA** (rédacteur → adaptateur régional → correcteur). Les types de documents, les agents, les fournisseurs IA et la tarification sont **configurables depuis l'espace administrateur** sans toucher au code.

Le projet est un monorepo npm simple avec deux sous-projets indépendants :

| Dossier | Rôle | Stack |
|---|---|---|
| `backend/` | API REST | Express 5 + TypeScript (ESM, `NodeNext`) + PostgreSQL (Drizzle ORM + `pg`) + Zod |
| `frontend/` | SPA | React 18 + Vite 5 + TypeScript + Tailwind CSS 3 + react-router-dom 6 + i18next |

Langue principale du code et des messages : **français** (erreurs API, messages UI, commentaires). La langue de l'interface est `fr` par défaut, `en` en second.

## Démarrage rapide

Prérequis : Node.js ≥ 18, PostgreSQL accessible via `DATABASE_URL` (migrations Drizzle appliquées automatiquement au démarrage), npm (le projet utilise aussi `pnpm-lock.yaml` à la racine mais `package-lock.json` est présent ; utilisez **npm**, c'est ce que les scripts racine utilisent).

```bash
npm run install:all   # installe backend/ et frontend/
npm run dev           # lance l'API (3001) + le frontend (5173) via concurrently
```

Autres scripts racine : `npm run build`, `npm start` (API seule), `npm run lint`.

- Frontend : http://localhost:5173 (proxy `/api` → http://localhost:3001)
- API : http://localhost:3001 — health check : `GET /api/health`

### Vérification des changements

```bash
npm --prefix backend test                  # suites verify*.ts + test/*.test.ts, une base PostgreSQL jetable par suite
npm --prefix backend run typecheck:tests   # typecheck de src, scripts et test
npm --prefix backend run typecheck    # = tsc --noEmit
npm --prefix frontend run lint        # = tsc --noEmit (avec noUnusedLocals/noUnusedParameters)
npm --prefix backend run build        # compile vers backend/dist
npm --prefix frontend run build       # build Vite
```

Le backend applique `tsc` sur `src/**/*` avec `strict: true` ; le frontend a `noUnusedLocals` et `noUnusedParameters` actifs — tout import ou variable inutilisée casse le typecheck.

### Suites de vérification (scripts verify*.ts)

En plus des 9 suites existantes, l'approche C ajoute 3 scripts de vérification (multi-tenant, auth API, routes B2B) — 42 cas au total :

```bash
npx tsx scripts/verifyTenant.ts       # 21 — multi-tenant, isolation, quotas
npx tsx scripts/verifyApiAuth.ts      #  9 — clés API, bcrypt, rotation
npx tsx scripts/verifyApi.ts          # 12 — cycle complet B2B, isolation, CRUD
npx tsx scripts/verifyBilling.ts      # 12 — quotas, reset mensuel, usage
npx tsx scripts/verifyWebhooks.ts     # 10 — webhooks sortants, HMAC, retry
```

## Compte administrateur par défaut

Créé automatiquement au premier démarrage (voir `backend/src/data/seed.ts`) :

- **E-mail** : `admin@binndi.com`
- **Mot de passe** : `Admin@2026!`

## Approche C : multi-tenant & API B2B

Le projet supporte un mode multi-tenant pour les institutions clientes (écoles, agences, ministères).

### Fichiers tenant (`src/tenant/`)

| Fichier | Rôle |
|---|---|
| `model.ts` | CRUD tenants, quotas par plan (`trial`/`starter`/`pro`/`enterprise`) |
| `userModel.ts` | Rattachement user-tenant + rôles (`owner`/`admin`/`member`) |
| `apiKey.ts` | Génération, hash bcrypt, vérification et rotation des clés API |
| `tenantContext.ts` | Middleware d'injection du tenant dans la requête |

### Routes API B2B (`src/routes/api/`)

Toutes sous `/api/v1`, authentifiées par clé API (`Authorization: Bearer ak_live_...`) :

| Route | Description |
|---|---|
| `GET /api/v1/tenant` | Info du tenant courant |
| `GET/POST /api/v1/documents` | Liste / création de documents |
| `GET /api/v1/documents/:id` | Récupération d'un document |
| `GET /api/v1/documents/:id/export` | Export (markdown, html, txt) |
| `GET/POST /api/v1/formats` | Liste / création de formats institutionnels |
| `PUT/DELETE /api/v1/formats/:id` | Mise à jour / suppression |
| `GET /api/v1/usage` | Quotas du mois en cours |
| `GET /api/v1/usage/history` | Historique 12 mois |
| `GET/POST /api/v1/keys` | Liste / création de clés API |
| `DELETE /api/v1/keys/:id` | Révocation d'une clé |
| `POST /api/v1/billing/check` | Vérifier quotas avant génération |
| `GET /api/v1/billing/usage` | Consommation mois en cours |
| `POST /api/v1/billing/checkout` | Créer session de paiement (Stripe) |
| `POST /api/v1/billing/webhook/stripe` | Webhook Stripe |

### Services webhooks (`src/services/webhooks.ts`)

| Fonction | Rôle |
|---|---|
| `dispatchWebhook(tenantId, event, payload)` | Envoie un webhook avec signature HMAC + retry exponentiel |
| `signWebhookPayload(secret, payload)` | Calcule la signature HMAC-SHA256 |
| `getPendingWebhookDeliveries(tenantId)` | Liste les webhooks en attente / échoués |
| `replayWebhookDelivery(deliveryId, tenantId)` | Rejoue un webhook échoué |

### Routes webhooks (`src/routes/api/webhooks.ts`)

| Route | Description |
|---|---|
| `GET /api/v1/webhooks/config` | Config webhook du tenant (URL, secret masqué) |
| `PUT /api/v1/webhooks/config` | Mettre à jour URL + secret webhook |
| `POST /api/v1/webhooks/emit` | Émettre un webhook de test |
| `GET /api/v1/webhooks/deliveries` | Webhooks en attente / échoués |
| `POST /api/v1/webhooks/replay` | Rejouer un webhook échoué |

### Services facturation (`src/services/billing.ts`)

| Fonction | Rôle |
|---|---|
| `getPlan(tenantId)` | Retourne le plan et ses quotas |
| `consumeDocumentQuota(tenantId)` | Incrémente + vérifie quota documents |
| `consumeReworkQuota(tenantId)` | Incrémente quota reworks |
| `consumeCreditsQuota(tenantId, amount)` | Incrémente + vérifie quota crédits |
| `resetMonthlyUsage()` | Reset mensuel (cron 1er du mois) |
| `getUsage(tenantId)` | Consommation courante |

### Conventions tenant

- **Isolation** : toutes les requêtes SQL embarquent `WHERE tenant_id = ?` — jamais de données cross-tenant.
- **Clés API** : préfixe `ak_live_`, hash bcrypt, la clé brute n'est retournée qu'une seule fois.
- **Quotas** : `usage_counters` par tenant + période (`YYYY-MM`), reset mensuel.
- **Mode `tenant_mode = off`** (défaut) : les colonnes `tenant_id` existent mais restent NULL — tout le code existant fonctionne inchangé.

### Portail tenant frontend (`frontend/src/pages/tenant/`)

Le portail B2B utilise une authentification par clé API Bearer (séparée de l'auth cookie JWT du consumer/admin).

| Fichier | Rôle |
|---|---|
| `lib/apiTenant.ts` | Client API tenant — header `Authorization: Bearer ak_…`, stockage localStorage |
| `lib/tenantStore.tsx` | Contexte React d'authentification tenant (login, logout, session) |
| `pages/tenant/TenantLayout.tsx` | Layout avec sidebar navigation |
| `pages/tenant/TenantLogin.tsx` | Connexion tenant (email + mot de passe + slug) |
| `pages/tenant/TenantDashboard.tsx` | Vue d'ensemble tenant (quotas, crédits, status) |
| `pages/tenant/TenantDocuments.tsx` | Liste + création de documents tenant |
| `pages/tenant/TenantFormats.tsx` | CRUD formats institutionnels tenant |
| `pages/tenant/TenantApiKeys.tsx` | Gestion des clés API tenant (créer, révoquer, copier) |
| `pages/tenant/TenantUsage.tsx` | Usage mensuel + historique |
| `pages/tenant/TenantSettings.tsx` | Config webhooks sortants + infos tenant |

**Routes frontend** : `/tenant/login`, `/tenant` (dashboard), `/tenant/documents`, `/tenant/formats`, `/tenant/api-keys`, `/tenant/usage`, `/tenant/settings`

### Conventions frontend tenant

- **Auth** : clé API stockée en `localStorage` (`binndi_tenant_api_key`), envoyée en header `Authorization: Bearer`
- **Session** : infos tenant + user en `localStorage` (`binndi_tenant`, `binndi_tenant_user`)
- **Isolation UI** : le portail tenant est séparé du consumer (pas de Navbar partagée, layout dédié)
- **Composants UI** : réutilise `Button`, `Field`, `Card`, `Modal`, `Toast` existants

## Structure du backend (`backend/src/`)

```
src/
├── index.ts            # Point d'entrée : migrations, seed(), balayages périodiques, Express, helmet, cors, rate limiting, montage des routes
├── config.ts           # Variables d'environnement (dotenv charge `backend/.env`, PORT, DATABASE_URL, JWT_SECRET, ADMIN_*…) + assertSafeConfig() (validation en production : JWT_SECRET de dev ou PORT invalide → exit 1)
├── db.ts               # Pool pg + instance Drizzle (`db`), runMigrations() (dossier `backend/drizzle/`), closePool()
├── schema.ts           # Schéma Drizzle (pgTable) de toutes les tables — source de vérité des migrations
├── types.ts            # Types partagés (User, Document, Agent, Provider, DocumentType, Settings…)
├── data/
│   ├── countries.ts    # Catalogue 5 régions + 45 pays (name, region, language, currency_code)
│   ├── currencies.ts   # Catalogue des devises
│   ├── seed.ts         # Seed idempotent : admin, providers, agents, document types, packs, settings, devises
│   ├── seedAgents.ts   # 4 agents préchargés (rédacteur, correcteur, adaptateur régional, rédacteur juridique)
│   └── seedDocumentTypes.ts  # Types de documents préchargés (champs, prompts, agents liés)
├── middleware/
│   ├── auth.ts         # signToken, requireAuth, requireAdmin, optionalAuth, getAuth (JWT Bearer + cookie HttpOnly), refresh tokens
│   ├── apiAuth.ts      # requireApiKey : authentification B2B par clé `ak_live_…` pour /api/v1
│   └── rateLimit.ts    # globalLimiter, authLimiter, registerLimiter, adminLimiter
├── tenant/             # Multi-tenant B2B : model (tenants), userModel (tenant_users), apiKey, tenantContext
├── routes/
│   ├── auth.ts         # register, login, me, profile (GET/PUT), config public
│   ├── catalog.ts      # regions, countries, document-types (publics), agents, packages, pricing, dashboard
│   ├── documents.ts    # CRUD documents + generate + export (markdown|html|docx|pdf)
│   ├── credits.ts      # purchase (simulation), transactions
│   ├── users.ts        # Admin : CRUD utilisateurs (sous /api/admin/users)
│   └── admin.ts        # Admin : document-types, agents, providers, packages, currencies, settings, overview
└── services/
    ├── ai.ts           # Client OpenAI-compatible + Anthropic, generateText (timeout 60s AbortController), AiError, listAvailableModels
    ├── audit.ts        # logAudit, extractIp (audit logging structuré, fail-open)
    ├── generator.ts    # Pipeline d'agents (writer → localizer → reviewer), renderTemplate, extractTitle
    ├── credits.ts      # getBalance, creditUser, debitUser, debitUserAtomic, refundUser, hasSufficientCredits
    ├── export.ts       # toMarkdown, toHtml, toDocxBuffer (docx), toPdfBuffer (pdfkit)
    ├── logger.ts       # Logger structuré pino (JSON en prod, pino-pretty en dev), createChildLogger
    ├── profile.ts      # Profil utilisateur réutilisable (champs personnels pré-remplis)
    ├── retention.ts    # runRetentionSweep (purge audit_logs > 1 an, webhook_payloads > 90j, paiements échoués > 30j)
    └── settings.ts     # getSetting/setSetting (table key/value), getSettings, devises, tarification par paliers
```

### Conventions backend à respecter

- **ESM strict** (`"type": "module"`, `module: NodeNext`) : les imports relatifs **doivent** porter l'extension `.js` même si le fichier source est `.ts` (ex. `import { config } from './config.js'`). Ne pas l'oublier.
- **PostgreSQL + Drizzle** : toutes les requêtes sont **asynchrones**. Passer par le query builder (`db.select()…`, `db.insert()…returning({ id })`) ; le SQL brut via `` sql`…` `` doit référencer les colonnes par `${table.colonne}` (jamais d'alias inventés comme `d.` ou `r.`). Les colonnes JSON (`fields`, `regions`, `countries`, `data`, `profile`, `metadata`…) sont en `jsonb` : Drizzle renvoie directement des objets.
- **Pièges Drizzle/PostgreSQL** (tous rencontrés lors de la migration, tous invisibles au typecheck) :
  - **Toujours `await`** les appels async (`getSetting`, `issueTokens`, services…). `Number(getSetting(…))` donne `NaN`, une promesse non attendue répond trop tôt ou fait planter.
  - **Colonnes `timestamp` : passer un `Date`**, jamais `toISOString()`. Bannir `as any` sur les valeurs insérées : il masque l'erreur jusqu'à l'exécution.
  - **Agrégats** : `COUNT(*)` et `SUM()` reviennent en **chaîne** avec `pg` → ajouter `.mapWith(Number)`. `SUM()` sur zéro ligne renvoie `NULL` → l'envelopper dans `COALESCE(…, 0)`.
  - **Booléens** : `accepted = true`, pas `= 1`.
  - **Pas de fonctions SQLite** : `json_set`/`json_extract` → `jsonb ||` / `->>` ; `datetime('now')` → `new Date()` ou `now()`.
  - **`GROUP BY`** : toute colonne non agrégée du `SELECT` doit figurer dans le `GROUP BY`.
  - **Chaînes SQL littérales** : doubler les apostrophes (`'Côte d''Ivoire'`).
- **Erreurs async** : Express 5 transmet les rejets des handlers `async` au middleware d'erreur (réponse 500) ; `index.ts` journalise aussi les `unhandledRejection`. Ne pas réintroduire de wrapper ni revenir à Express 4.
- **Migrations** : modifier `src/schema.ts` puis `npx drizzle-kit generate` (dans `backend/`) ; les migrations de `drizzle/` sont appliquées au démarrage par `runMigrations()`.
- **Validation** : toutes les entrées passent par **Zod** (`z.object(...).safeParse(req.body)`), première erreur renvoyée en `400` avec `{ error: message }`.
- **Réponses d'erreur** : toujours `{ error: string }`, en français. Statuts utilisés : `400` invalide, `401` non authentifié, `403` interdit, `404` introuvable, `409` conflit/état, `402` crédits insuffisants, `500` erreur interne, `502` erreur fournisseur IA (`AiError.status = 502`).
- **Auth** : `requireAuth` injecte `userId` et `role` sur la requête (`req as Request & AuthenticatedRequest`). `requireAdmin` se place après `requireAuth`. Les routes admin (`users.ts`, `admin.ts`) appliquent `router.use(requireAuth, requireAdmin)`.
- **Transactions SQL** : utiliser `await db.transaction(async (tx) => { … })` et passer par `tx` à l'intérieur (crédits, suppression de compte).
- **Seed idempotent** : `seed()` est appelé au démarrage dans `index.ts` ; chaque bloc ne s'exécute que si la table est vide. Ne jamais supprimer les données utilisateur.

### Base de données (schéma clé)

Schéma complet dans `src/schema.ts`. Tables principales : `users`, `refresh_tokens`, `providers`, `agents`, `document_types`, `documents`, `credit_packages`, `transactions`, `settings` (key/value), `currencies`, `rework_refusals`, `notifications`, `doc_format_variants`, `document_versions`, `deliveries`, `variant_suggestions`, `payment_orders`, `audit_logs`, et pour le B2B `tenants`, `tenant_users`, `api_keys`, `usage_counters`, `webhook_deliveries`.

- `documents.status` : `draft` → `generating` → `generated` | `error`.
- Rôles d'agents : `writer` (rédacteur), `reviewer` (correcteur), `localizer` (adaptateur régional).
- Types de fournisseurs : `openai` (compatible : OpenAI, DeepSeek, Groq, Mistral, Ollama…) ou `anthropic`.
- Migrations : générées par drizzle-kit dans `backend/drizzle/`, appliquées au démarrage (`runMigrations()`). Ne jamais éditer une migration déjà appliquée : en générer une nouvelle.

### Pipeline de génération (`services/generator.ts`)

1. Vérification des crédits puis débit atomique (`debitUserAtomic` — check + debit dans une seule transaction PostgreSQL).
2. Statut passé à `generating`, appel de `runAgentPipeline` :
   - **writer** (obligatoire) reçoit `system_prompt` du type + données utilisateur + contexte géographique ;
   - **localizer** (si pays renseigné, différent du writer) adapte ;
   - **reviewer** (si différent du writer) corrige.
   - Dédoublonnage des agents déjà utilisés dans la chaîne.
3. Succès → statut `generated`, contenu + titre extrait du premier heading (`extractTitle`), `credits_charged` = coût du type.
4. Échec → statut `error`, message stocké, **remboursement automatique** (`refundUser`).

### Modification d'un document — harness VERROUILLÉ (`services/rework.ts`)

`POST /api/documents/:id/rework` (document généré uniquement, coût = `credits_cost`, débit/remboursement comme la génération) permet de demander à l'IA de **modifier** le document existant (contenu, ton, style) au lieu de le régénérer entièrement.

Le prompt système et les garde-fous sont **verrouillés dans le code** (`services/rework.ts`) :

- `REWORK_SYSTEM_PROMPT` est une constante — **jamais** stockée en base (donc pas éditable via l'admin), **jamais** envoyée par le client, et le `system_prompt` de l'agent du type n'est **pas** utilisé.
- La réponse de l'IA est contrainte à une enveloppe JSON stricte `{"accepted", "reason", "content"}` ; tout JSON mal formé est rejeté côté serveur.
- `accepted:false` (demande hors périmètre : nouvelle rédaction, question générale, contenu non administratif…) → `400` avec la raison, statut du document restauré, **remboursement**, et **journalisation** dans la table `rework_refusals` (utilisateur, document, type, demande, raison, modèle) — consultable via `GET /api/admin/rework-refusals` et la page admin « Refus du harness ».
- **Sanctions par utilisateur** : l'endpoint renvoie aussi `by_user` (comptage des refus par utilisateur, dernier refus, statut du compte). Le réglage admin `rework_refusal_block_threshold` (0 = désactivé) déclenche un **blocage automatique** du compte (`is_active=0`, `users.blocked_at`/`users.block_reason` remplis, jamais sur un compte admin) quand un utilisateur atteint le seuil. Un **délai de grâce** est appliqué : au premier dépassement du seuil, un e-mail d'avertissement est envoyé une seule fois (`users.rework_warned_at` marqué, `sendAccountWarningEmail`) ; le blocage n'intervient qu'après `rework_refusal_grace_refusals` refus supplémentaires comptabilisés dans la fenêtre courante (`users.rework_grace_count`) (0 = blocage immédiat au seuil, sans avertissement). Le délai de grâce **expire** après `rework_refusal_grace_days` jours (0 = illimité) : à l'expiration l'avertissement est caduc et un nouveau cycle repart au prochain dépassement (nouvel avertissement). La logique de sanction (y compris l'expiration et le compteur) est dans `services/sanctions.ts` — fonctions pures `graceExpiresAt`/`sanctionStatus` utilisées aussi par l'UI admin (statut intermédiaire « Averti », date d'expiration du délai, filtres par statut sur la page « Refus du harness »). La réactivation remet `rework_warned_at` et `rework_grace_count` à zéro (nouveau cycle). Blocage/réactivation manuels possibles depuis la page « Refus du harness » (via `PATCH /api/admin/users/:id { is_active }`). À chaque blocage automatique, un e-mail de notification (motif + recours) est envoyé à l'utilisateur via `services/mailer.ts`. Le blocage manuel depuis la page « Refus du harness » ouvre une modale avec un **motif personnalisable** (`PATCH /api/admin/users/:id { is_active: false, block_reason }`) : le motif est conservé en base (`users.block_reason`) et envoyé dans l'e-mail de blocage (mode `manual`). Une réactivation (`is_active: true`) envoie aussi un e-mail de notification à l'utilisateur (`sendAccountReactivatedEmail`). Les administrateurs sont **alertés** (in-app + e-mail) quand un compte passe en statut « Averti » et quand son délai de grâce approche de l'expiration (`services/notifications.ts`, réglage `rework_refusal_grace_alert_days`, 0 = désactivé) — voir « Notifications admin » ci-dessous.

### Notifications admin (`services/notifications.ts`)

Table `notifications` (destinataire, type, `ref_key`, données JSON, `read_at`) — **dédupliquée** par index unique `(user_id, ref_key)` : chaque alerte (type + cible + cycle d'avertissement) n'est créée qu'une seule fois. Deux types : `user_warned` (passage en « Averti », émis par `sanctions.ts`) et `grace_expiring` (expiration proche, émis par `sweepGraceExpirations()` — au démarrage du serveur puis toutes les 30 min dans `index.ts`). `notifyAdmins` crée la notification chez chaque admin actif et envoie l'e-mail d'alerte (fire-and-forget, builders purs `buildAdminUserWarnedMail`/`buildAdminGraceExpiryMail` dans `mailer.ts`). API : `GET /api/admin/notifications`, `POST /api/admin/notifications/:id/read`, `POST /api/admin/notifications/read-all`. UI : cloche dans la navbar (composant `AdminNotifications`, hook `useAdminNotifications` — polling 30 s, badge non-lu, « tout marquer comme lu », lien vers la page « Refus du harness »).

### E-mail (`services/mailer.ts`)

Envoi SMTP via **nodemailer**, configuré par les réglages admin (`mail_enabled`, `smtp_host`, `smtp_port`, `smtp_user`, `smtp_pass`, `smtp_from`). `smtp_pass` est en écriture seule (jamais renvoyé par l'API). Tant que le SMTP n'est pas activé, les e-mails sont journalisés en console (`[mail:dev]`) — l'envoi ne fait jamais échouer un flux. `POST /api/admin/settings/test-email` envoie un e-mail de test à l'admin connecté. `sendAccountBlockedEmail` compose l'e-mail de blocage de compte (`buildAccountBlockedMail` est pur et testable) : mode `auto` (seuil atteint) ou `manual` (administrateur), avec motif personnalisable (`reason`) — sans motif, un texte par défaut propre à chaque mode est utilisé. `sendAccountReactivatedEmail`/`buildAccountReactivatedMail` notifient l'utilisateur de la réactivation de son compte par un administrateur.
- `validateReworkContent` vérifie la structure du contenu renvoyé (lettre : 7 sections `::...` toutes présentes, aucun texte hors sections ; générique : Markdown simple sans marqueurs) avant écriture en base.
- Vérifications : `npx tsx scripts/verifyReworkHarness.ts` (fonctions pures, sans IA).

Ne jamais rendre ce prompt ou ces contrôles configurables (UI admin, DB, client).

### Conformité documentaire (`services/conformity.ts`)

Couche d'acceptation : validation du document généré/modifié contre un **variant de format institutionnel** par (type de document × pays × type d'institution). Même philosophie que le harness — **le spec de format est de la DONNÉE (table `doc_format_variants`, éditée en admin) ; les RÈGLES de validation sont du CODE (jamais configurables)** :

- `normalizeFormatVariant` (pur) normalise le spec (dimensions : `recipient`, `closing`, `required_mentions`, `attachments`, `content_overrides`) ; `resolveFormatVariant` applique la priorité (type,pays,institution) > (type,pays) > (type,région) > (type,global), tie-break par id le plus récent.
- `validateConformity` (pur) retourne `{ score, status: conform|warning|nonconform, checks, suggestions }` : « conforme » exige score ≥ 80 **et** zéro déficience `error` ; un variant non vérifié plafonne à `warning`. `checkFactualGrounding` (R3) signale en warning les montants/références/dates aberrantes non ancrées dans les données saisies.
- **Boucle d'auto-correction** : `runConformityFix` (prompt `CONFORMITY_FIX_PROMPT` verrouillé, t=0.2, max 1 itération) applique `buildConformityInstruction` (ciblée, jamais « réécris tout ») avec garde anti-régression (structure cassée ou score non amélioré → contenu d'origine conservé).
- **Fail-open obligatoire** : `applyDocumentConformity` (appelée par `routes/documents.ts` après génération ET après rework) ne remonte jamais d'exception — toute erreur est loggée `[conformity]` et le flux continue sans badge. Invariant crédits intact (débit unique, remboursement en cas d'échec réel). Réglage `conformity_autofix` (défaut 1, Paramètres → Conformité documentaire) active la passe d'auto-correction.
- Le harness `rework.ts` injecte le format comme **référence contextuelle** dans le prompt utilisateur (`buildReworkUserPrompt`) — jamais dans le prompt système verrouillé.
- Endpoints admin : CRUD `/api/admin/format-variants`, `GET /api/admin/overview` expose `format_coverage` / `conformity_pass_rate` / `conformity_by_type`. UI : page « Formats institutionnels », badge + checklist dans `DocumentView`, cartes dans la vue d'ensemble.
- Vérifications : `npx tsx scripts/verifyConformity.ts` (fonctions pures + résolution, sans IA) — première suite de tests du projet avec fixtures.

Ne jamais rendre les règles de validation configurables (UI admin, DB, client).

### Cycle de vie du document (`services/lifecycle.ts`)

Les documents sont des objets vivants : statuts étendus (`draft → generating → generated → delivered`, `renewed`, `archived` terminal), **versionnage automatique** à chaque mutation, délivrance avec expiration, renouvellement et restauration :

- **Transitions verrouillées** : `canTransition`/`assertTransition` (table `TRANSITIONS` dans le code, jamais configurable). `archived` est terminal (aucune sortie). La génération sur un document `delivered`/`renewed` produit le statut `renewed` (renouvellement) ; une modification (`rework`) préserve le statut de cycle de vie.
- **Versionnage** : `recordVersion` crée une version par mutation (source `generated|rework|renewed|restore`) dans `document_versions` (cascade ON DELETE) et incrémente `documents.version` (0 = brouillon sans contenu). `listVersions` (tri descendant), `restoreVersion` remet un contenu antérieur (nouvelle version `restore`, refusée sur document archivé).
- **Délivrance** : `deliverDocument` (statut `delivered`, `delivered_at`, `expires_at` = validité par défaut **90 jours**, personnalisable via `validity_days` ≤ 3650). Refusée hors statut `generated` (double délivrance interdite).
- **Expiration** : `daysUntilExpiry` (négatif = expiré), `expiringDocuments(n)` / `expiredDocuments()` pour les rappels. Badges « Expiré » / « Expire dans X j » / « Valide X j » dans `DocumentView` et la liste.
- Endpoints : `POST /api/documents/:id/deliver`, `POST /api/documents/:id/archive`, `GET /api/documents/:id/versions`, `POST /api/documents/:id/versions/:version/restore` ; `GET /api/documents/:id` renvoie `days_until_expiry`. UI : boutons Délivrer/Renouveler/Archiver/Historique dans `DocumentView`, panneau d'historique avec restauration, statuts + badges d'expiration dans la liste.
- Vérifications : `npx tsx scripts/verifyLifecycle.ts` (35 cas, sans IA).

Ne jamais ouvrir de transition interdite (surtout depuis `archived`), et ne jamais laisser le versionnage contourner l'invariant crédits (le renouvellement débite comme une génération, la restauration est gratuite).

### Boucle d'acceptation (`services/acceptance.ts`)

Mesure réelle du KPI « documents acceptés / documents générés » : chaque **remise effective** d'un document (délivrance **ou** renouvellement — chaque période de validité est une remise) crée une ligne dans la table `deliveries`, et l'utilisateur renseigne un **verdict post-livraison** (accepté / refusé + motif fermé) :

- **Règles verrouillées dans le code** : motifs de rejet fermés `structure|mentions|destinataire|registre|pieces|autre` (`REJECTION_REASONS`, jamais configurables) ; `acceptance_rate` = **acceptés / verdicts renseignés** (jamais / total remises) ; un feedback ne crée **jamais** de remise ; le verdict est **réversible** tant que le document n'est pas archivé (nouveau verdict = remplacement sur la même remise, `feedback_at` mis à jour).
- `createDelivery(docId)` est appelé par `POST /api/documents/:id/deliver` (après `deliverDocument`) et par la génération d'un renouvellement (statut `renewed`) — **fail-open** : une erreur est loggée `[acceptance] delivery-failed` et ne bloque jamais le cycle de vie.
- `POST /api/documents/:id/feedback` `{ accepted, rejection_reason?, details? }` (Zod, `requireAuth`) : 404 si le document n'appartient pas à l'utilisateur, 409 si le statut n'est pas `delivered`/`renewed` ou s'il n'existe aucune remise, 400 si `accepted=false` sans motif. Aucun coût en crédits, aucune sanction, aucun changement de statut.
- `GET /api/documents/:id` renvoie `delivery` (dernière remise : `{ id, accepted, rejection_reason, details, feedback_at, created_at }`, `null` si aucune) — pilote la carte de sondage dans `DocumentView`.
- **Admin** : `GET /api/admin/deliveries` (stats globales + `by_type`/`by_country`/`by_variant` + ventilation des motifs + rejets récents) ; `GET /api/admin/overview` expose `acceptance: { answered, accepted, rate }`. UI : page « Acceptation des documents » (`AdminDeliveries`), carte sondage dans `DocumentView` (repliable, correction de verdict).
- Vérifications : `npx tsx scripts/verifyAcceptance.ts` (42 cas, sans IA).

Le sondage est une couche orthogonale au cycle de vie : aucune transition de statut, aucun débit, aucun e-mail. Ne jamais rendre les motifs de rejet ou le dénominateur du taux configurables.

**Relance du sondage par e-mail (B4 phase 3)** : un balayage périodique (démarrage + toutes les 30 min dans `index.ts`, pattern `sweepGraceExpirations`) envoie **un** e-mail de relance aux remises sans verdict plus anciennes que `acceptance_reminder_days` jours (réglage admin, défaut 7, **0 = désactivé**) :

- `pendingAcceptanceReminders(days)` : éligibilité verrouillée (`accepted IS NULL AND feedback_at IS NULL AND reminded_at IS NULL`, document `delivered`/`renewed`, `created_at <= now - N jours`) ;
- `deliveries.reminded_at` : marqueur d'envoi — **une seule relance par remise** (D1) ; posé uniquement si l'envoi n'a pas levé (un échec SMTP laisse la remise éligible au prochain balayage, log `[acceptance] reminder-failed`) ;
- `buildAcceptanceReminderMail` (`services/mailer.ts`) : builder **pur** (sujet « Votre document « … » a-t-il été accepté ? », corps en français, HTML escapé) — testé sans SMTP via le paramètre `sender` injectable de `sweepAcceptanceReminders` ;
- UI : réglage dans `AdminSettings` (carte « Sondage d'acceptation (B4) »).
- Vérifications : `npx tsx scripts/verifyReminder.ts` (28 cas, sans IA).

### Enrichissement des variants (`services/enrichment.ts`)

Boucle d'apprentissage de B1+B2 : les **détails libres des rejets** (B4) sont agrégés par variant (et par contexte sans variant) et transformés en **suggestions de spec** — l'écriture reste **toujours une décision d'admin** :

- **Extraction pure et déterministe** (sans IA) : `extractCandidatePhrases` (n-grammes 2–4, stopwords fr/en en bordure, comptage **une fois par détail**, seuil `minFrequency` ≥ 2, frontières de phrase `. ! ? ;`, redondance retirée — le fragment le plus long gagne). Valeurs normalisées via `normFragment` (accents supprimés).
- **`rejectionInsights()`** (admin) : rejets `accepted=0` groupés par `format_variant_id` ; les rejets **sans variant** sont groupés par (type × pays) — signal de couverture. Par groupe : `total_rejections`, `by_reason` (motifs fermés B4), `candidates`, `samples` (détails récents). Candidats par motif : `mentions` → mention, `pieces` → pièce jointe (n-grammes) ; `destinataire` → destinataire, `registre` → formule de politesse (détail complet). `already_applied` = déjà dans le spec courant OU dans l'audit (comparaison normalisée).
- **`applyVariantSuggestion(variantId, kind, value, adminId)`** : uniquement via `POST /api/admin/enrichment/apply` (Zod, admin requis). Garde-fous : 404 (variant inconnu), 400 (vide / kind invalide / trop long — caps 300/300/500/1000 / liste pleine à 20), 409 (déjà présente, dédup normalisée). Mention/pièce ajoutées à la liste, destinataire/formule remplacés ; **chaque application est tracée** dans `variant_suggestions` (audit : variant, kind, valeur, admin, date).
- Endpoints : `GET /api/admin/enrichment` (groupes triés par rejets décroissants) ; `POST /api/admin/enrichment/apply`. UI : page « Enrichissement des formats » (`AdminEnrichment`, icône `Sparkles`, lien « Créer un variant » pour les contextes sans variant).
- Vérifications : `npx tsx scripts/verifyEnrichment.ts` (43 cas, sans IA).

Ne jamais écrire dans `doc_format_variants` depuis un flux automatique : toute suggestion passe par l'endpoint admin. La table `variant_suggestions` est une trace, jamais une source d'écriture.

### Export (`services/export.ts`)

Formats : `markdown`, `html` (convertisseur maison), `docx` (lib `docx`), `pdf` (lib `pdfkit`, avec en-tête/pied de page). Le routeur `GET /api/documents/:id/export?format=...` fixe `Content-Disposition: attachment`.

### Paiement réel — K-PAY (`services/payment.ts`)

**Approche A** : paiements réels via **K-PAY**, un agrégateur pan-africain couvrant 12 pays et 23 opérateurs Mobile Money (Orange, MTN, Airtel, M-Pesa) + cartes Visa/Mastercard.

- **Table** : `payment_orders` (id, user_id, package_id, kpay_payment_id, kpay_tid, amount, currency, phone_number, status, webhook_received_at, webhook_payload, metadata, created_at, paid_at).
- **Service** : `services/payment.ts` — `initiatePayment()` (crée une ordre + appelle K-PAY API), `handleKpayWebhook()` (vérifie signature HMAC-SHA256, idempotence, transaction atomique crédit+update), `getPaymentStatus()`, `expirePendingPayments()` (sweep 15 min).
- **Routes** : `routes/payments.ts` — `POST /api/payments/initiate`, `GET /api/payments/:id/status`, `POST /api/payments/webhook/kpay` (webhook), `GET /api/payments` (historique), `GET /api/admin/payments`, `GET /api/admin/payments/stats`.
- **Mode dual** : `payment_mode` (sandbox/live) — en sandbox, `POST /api/credits/purchase` fonctionne comme simulation ; en live, il retourne `400` avec `use_payments: true` pour rediriger vers `/api/payments/initiate`.
- **Sécurité** : webhooks signés (HMAC-SHA256), idempotence (ignorer doublons), rate limiting (5/min/user sur initiate), audit trail (webhook_payload stocké).
- **Admin** : settings `kpay_enabled`, `payment_mode`, `kpay_api_key`, `kpay_username`, `kpay_password`, `kpay_retailer_id`, `kpay_webhook_secret`, `kpay_default_provider` — configurables dans AdminSettings.
- **Frontend** : `PaymentModal` (sélection provider, saisie téléphone), `PaymentWaiting` (polling 3s, timeout 5 min), intégration dans `Pricing.tsx`.
- **Vérifications** : `npx tsx scripts/verifyPayment.ts` (32 cas, sans clé K-PAY).

### Rate limiting (`middleware/rateLimit.ts`)

Protection contre le brute-force et le spam via `express-rate-limit` :

- **Global** (`globalLimiter`) : 1000 requêtes / 15 min par IP — appliqué à toutes les routes dans `index.ts` (la SPA fait plusieurs appels par écran, doublés en dev par `React.StrictMode`).
- **Admin** (`adminLimiter`) : 600 requêtes / 15 min par IP — monté **une seule fois** sur `/api/admin` (couvre aussi `/api/admin/users`).
- **Login** (`authLimiter`) : 5 tentatives / 15 min par IP — monté AVANT les routes auth sur `/api/auth/login`.
- **Register** (`registerLimiter`) : 3 comptes / heure par IP — monté sur `/api/auth/register`.
- **Payments initiate** : rate limiting dédié dans `routes/payments.ts` (5/min par user, en mémoire).

### Chiffrement des clés sensibles (`services/crypto.ts`)

AES-256-GCM applicatif pour protéger les données sensibles au repos :

- **Clé** : variable d'environnement `DATA_ENCRYPTION_KEY` (hex, 32 bytes). Si absente (dev mode), pas de chiffrement — les valeurs passent telles quelles.
- **Format** : `enc:iv:ciphertext:tag` (hex). Préfixe `enc:` détecté par `isEncrypted()`.
- **Backward-compat** : `decrypt()` retourne la valeur telle quelle si elle ne commence pas par `enc:` — pas de migration destructrice nécessaire.
- **Colonnes chiffrées** : `providers.api_key`, `settings.smtp_pass`, `settings.kpay_password`, `settings.kpay_webhook_secret`.
- **Intégration** : `services/settings.ts` chiffre/déchiffre automatiquement les `SENSITIVE_KEYS`. `routes/admin.ts` chiffre `api_key` à l'écriture providers.

### Endpoints RGPD (`routes/user.ts`)

Droits fondamentaux des utilisateurs (RGPD art. 17 et 20) :

- **`DELETE /api/user/account`** (`requireAuth`) : suppression complète et irréversible en transaction PostgreSQL — documents + versions (CASCADE), transactions, payment_orders, notifications, rework_refusals, deliveries, puis le compte. Action journalisée `[rgpd] account_deleted`.
- **`GET /api/user/export`** (`requireAuth`) : export JSON structuré contenant user (sans password_hash), profile, documents, transactions, payments. Téléchargé comme fichier `binndi-export-{id}-{ts}.json`.

### Atomicité débit crédits (`services/credits.ts`)

`debitUserAtomic(userId, amount, description): boolean` fusionne `hasSufficientCredits()` et `debitUser()` dans une **seule transaction PostgreSQL**. ⚠️ Sous PostgreSQL (isolation `READ COMMITTED`), la lecture du solde n'est pas verrouillée : deux débits concurrents peuvent encore passer tous les deux. Il faut ajouter un `SELECT … FOR UPDATE` (`.for('update')` en Drizzle) ou un `UPDATE … WHERE credits >= amount` conditionnel. Retourne `true` si succès, `false` si solde insuffisant (aucun effet de bord). Utilisé par `routes/documents.ts` pour la génération et la modification.

- Vérifications : `npx tsx scripts/verifySecurity.ts` (20 cas : crypto, debitAtomic, chiffrement settings, RGPD).

### Structured logging (`services/logger.ts`)

Logger structuré **pino** (Phase 3 sécurité) — remplace tous les `console.log/error/warn` du backend :

- **Format** : JSON sur stdout en production (shipable vers Grafana, Datadog, Sentry), `pino-pretty` coloré en développement.
- **Niveaux** : trace < debug < info < warn < error < fatal. Configurable via `LOG_LEVEL` (défaut: `info` en prod, `debug` en dev).
- **Child loggers** : `createChildLogger(module)` crée un sous-logger avec un préfixe de contexte (ex: `payment`, `acceptance`, `sanctions`). Chaque module importe et utilise son propre child logger.
- **Convention** : `log.info({ key: value }, 'Message.');` — les données structurées en premier argument, le message lisible en second.
- **Exception** : `config.ts` utilise `console` directement (chargé avant logger.ts, pas de dépendance circulaire).
- **Pentest** : checklist complète dans `docs/PENTEST-checklist.md` (45 contrôles ✅, 10 ⚠️ de déploiement).

## Structure du frontend (`frontend/src/`)

```
src/
├── main.tsx           # Bootstrap : BrowserRouter + AuthProvider + ToastProvider + i18n
├── App.tsx            # Routes + Protected (auth/admin) + Shell (Navbar/Footer)
├── i18n.ts            # i18next fr/en, persistance localStorage 'binndi-lang'
├── locales/           # fr.json, en.json (traductions UI)
├── lib/
│   ├── api.ts         # Client fetch : getToken/setToken, ApiError, api.get/post/put/patch/del, downloadFile
│   ├── store.tsx      # AuthContext : user, settings, publicConfig, login/register/logout/refreshUser
│   ├── money.ts       # formatMoney / formatUnitPrice (position de la devise, décimales)
│   ├── trDb.ts        # Traduction des données venant de la DB (voir ci-dessous)
│   └── types.ts       # Types partagés (miroir du backend)
├── components/
│   ├── Layout.tsx     # Navbar, Footer
│   ├── Markdown.tsx   # Rendu Markdown sécurisé (aucun HTML brut)
│   └── ui/            # Button, Field, LangSwitcher, Modal, Toast
├── pages/
│   ├── Landing.tsx, Login.tsx, Register.tsx, Pricing.tsx
│   ├── Dashboard.tsx, Documents.tsx, DocumentWizard.tsx, DocumentView.tsx, Profile.tsx
│   └── admin/         # AdminOverview, AdminUsers, AdminDocTypes, AdminAgents, AdminProviders,
│                      # AdminPackages, AdminCurrencies, AdminSettings, AdminLayout, constants.ts
└── styles/            # index.css (Tailwind + thème)
```

### Conventions frontend à respecter

- **Import sans extension** : `import App from './App'` (pas de `.tsx`/`.js`). `moduleResolution: bundler` + `allowImportingTsExtensions`.
- **Routes** (voir `App.tsx`) : `/`, `/login`, `/register`, `/pricing` publics ; `/dashboard`, `/documents`, `/documents/new`, `/documents/:id`, `/profile` protégés ; `/admin` (et sous-routes `users`, `document-types`, `agents`, `providers`, `packages`, `currencies`, `settings`) réservé admin via `<Protected admin>`.
- **État global** : `useAuth()` depuis `lib/store.tsx` pour l'utilisateur, les réglages et la config publique. Le token est stocké dans `localStorage` (`binndi_token`) ; tout `401` déclenche l'événement `binndi:unauthorized` qui déconnecte.
- **Traductions UI** : i18next (`useTranslation`), clés dans `locales/{fr,en}.json`. Le switch de langue est dans `components/ui/LangSwitcher.tsx`.
- **Traductions des données DB** : les libellés venant de la base (types de documents, champs, options, pays, agents, packs) ne sont PAS dans i18next — ils passent par `trDb.ts` (`trDb`, `trDbField`, `trDbOpt`, `trDbCat`, `trDbDesc`, `trDbHelp`, `trDbPh`, `trDbBadge`, `trDbStatus`). Pour traduire une nouvelle chaîne DB en anglais, ajouter l'entrée dans le dictionnaire `DICT` de `trDb.ts`. La langue française renvoie la chaîne telle quelle.
- **Style** : Tailwind avec la palette custom du `tailwind.config.js` (`forest`, `sand`, `clay`, `gold`, `ink`), polices Fraunces/Manrope. Icônes : `lucide-react`. Utiliser les classes du thème existant plutôt que d'en créer de nouvelles.
- **API** : toujours via `api.*` de `lib/api.ts` (le token est injecté automatiquement). Pour les téléchargements : `downloadFile(path, fallbackName)`.
- **Argent** : formater via `formatMoney`/`formatUnitPrice` (devise active, position avant/après).

## Flux principal (génération d'un document)

1. L'utilisateur choisit un type de document (`/documents/new`) → `GET /api/document-types` (publics) + `GET /api/countries`.
2. Le formulaire (`DocumentWizard`) affiche les champs du type (`fields`) ; les champs personnels du profil (`GET /api/auth/profile`) pré-remplissent automatiquement les champs dont le `name` est dans `PROFILE_FIELDS` (`services/profile.ts`).
3. Création du brouillon (`POST /api/documents`) → statut `draft`, et `mergeProfileFromDocument` enregistre au passage les champs personnels dans le profil.
4. `POST /api/documents/:id/generate` exécute le pipeline d'agents (voir ci-dessus), débite puis éventuellement rembourse.
5. `DocumentView` affiche le contenu (Markdown rendu), permet de réexporter en markdown/html/docx/pdf, et de régénérer.

## Variables d'environnement (backend)

| Variable | Défaut | Description |
|---|---|---|
| `PORT` | `3001` | Port de l'API |
| `HOST` | `0.0.0.0` | Interface d'écoute |
| `DATABASE_URL` | `postgresql://binndi:binndi@localhost:5432/binndi` | Chaîne de connexion PostgreSQL |
| `DATA_ENCRYPTION_KEY` | — (dev sans chiffrement) | Clé hex 32 octets pour le chiffrement AES-256-GCM des secrets |
| `JWT_SECRET` | valeur de dev | Secret JWT (à changer en prod) |
| `JWT_EXPIRES_IN` | `7d` | Durée de validité du token |
| `FRONTEND_ORIGIN` | `*` | Origines CORS (séparées par des virgules) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | défauts dev | Compte admin créé au premier démarrage |

Les **clés API des fournisseurs IA** ne se configurent PAS par variables d'environnement : elles sont saisies dans l'espace admin (Fournisseurs IA) et stockées en base. L'API ne renvoie jamais la clé — seulement `has_key`.

## Points d'attention / pièges courants

- **Extensions `.js` dans les imports backend** : le plus gros piège du projet ; oublier l'extension casse le build NodeNext.
- **JSON en base** : colonnes `jsonb`, Drizzle lit et écrit des objets directement. Certaines routes gardent un `typeof x === 'string' ? JSON.parse(x) : x` hérité de SQLite : c'est inoffensif, mais inutile dans le nouveau code.
- **Tests** : `npm --prefix backend test` avant tout commit touchant au backend. Un parcours d'argent ou une route modifiée doit avoir son cas dans `backend/test/`.
- **Écrire du `jsonb`** : passer l'objet, jamais `JSON.stringify(...)`. Drizzle encode déjà : une chaîne serait encodée deux fois et invisible pour `->>` et `||`.
- **Paiements** : toute issue K-PAY passe par `settlePayment` (`services/payment.ts`), qui crédite une seule fois. Ne jamais créditer un achat ailleurs. `PUBLIC_URL` est nécessaire en production.
- **Ne jamais confondre un import de table et une variable locale** : `res.json({ providers })` a renvoyé l'objet table Drizzle au lieu de la liste (structure circulaire → crash). Nommer les résultats différemment des tables (`providersList`).
- **Frontend strict** : `noUnusedLocals`/`noUnusedParameters` — supprimer tout code mort, sinon le typecheck échoue.
- **Le seed s'exécute à chaque démarrage** : ne pas le rendre destructif ; les blocs sont gardés par des comptages de lignes.
- **Coût en crédits** : toute génération **et toute modification** (`rework`) débite `document_types.credits_cost` et rembourse automatiquement en cas d'échec (ou de refus hors périmètre pour le rework) — ne pas casser cette invariante.
- **Harness de modification verrouillé** : le prompt et les contrôles de `services/rework.ts` ne doivent jamais devenir configurables (voir section dédiée).
- **Sécurité** : mots de passe bcrypt (10 rounds), JWT, rôles, `is_active` vérifié à chaque requête authentifiée, rendu Markdown sécurisé (pas d'HTML brut), clés API jamais renvoyées, cookie HttpOnly (Phase 2), audit logging structuré (Phase 2), timeout IA 60s (Phase 2), rétention données (Phase 2), structured logging pino (Phase 3), pentest checklist (Phase 3).
- **La devise** : le réglage `currency` doit référencer un code existant dans `currencies` (sinon migration forcée vers `XOF` au seed).

## Tâches courantes

- **Ajouter un type de document** : via l'admin (`AdminDocTypes`) ou en éditant `seedDocumentTypes.ts` (slug unique, champs, `system_prompt`, agents `writer_agent_id`/`localizer_agent_id`/`reviewer_agent_id`, `credits_cost`).
- **Ajouter un agent** : via l'admin ou `seedAgents.ts` (rôle `writer`/`reviewer`/`localizer`, prompt système ≥ 20 caractères).
- **Ajouter un pays/région** : `data/countries.ts` (et la devise correspondante dans `data/currencies.ts` si absente).
- **Traduire une chaîne DB en anglais** : ajouter l'entrée dans `DICT` de `frontend/src/lib/trDb.ts` (préfixes `field:`, `opt:`, `desc:`, `category:`, `help:`, `placeholder:`, `badge:`, `status:`).
- **Nouveau format d'export** : ajouter une branche dans `routes/documents.ts` (`/:id/export`) + une fonction dans `services/export.ts` + le bouton dans `DocumentView.tsx`.
