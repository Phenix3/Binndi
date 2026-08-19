# PLAN: Sécurité & Confidentialité des données utilisateurs

Statut : PRÊT POUR EXÉCUTION · Branche cible : `feature/securite-rgpd` · Base : `main`
Spec de référence : `docs/superpower/specs/SPEC-securite-confidentialite.md`
Mode de revue : **SELECTIVE EXPANSION** — scope de la spec conservé + durcissements issus de l'audit.

---

## Décisions de revue (prises dans ce plan, réversibles)

| # | Décision | Choix | Alternative |
|---|---|---|---|
| D1 | **Rate limiting** | `express-rate-limit` (middleware standard, bien maintenu) | `rate-limiter-flexible` (plus complexe) |
| D2 | **Chiffrement clés** | AES-256-GCM applicatif via `crypto` natif (pas de dépendance externe) | `node-crypto` + KMS externe (AWS KMS, Vault) |
| D3 | **RGPD suppression** | Hard delete en transaction (documentations RGPD recommandent la suppression effective) | Soft delete + rétention 30j |
| D4 | **RGPD export** | JSON structuré (simple, testable) | ZIP avec CSV (plus lisible mais plus complexe) |
| D5 | **Atomicité crédits** | Nouvelle fonction `debitUserAtomic()` avec transaction SQLite | Verrou applicatif (advisory lock) |
| D6 | **Cookie HttpOnly** | Phase 2 avec backward-compat 30j (header + cookie) | Migration immédiate (casserait les sessions) |
| D7 | **Audit logging** | Table SQLite `audit_logs` (simplicité, pas de dépendance externe) | Service externe (Sentry, Datadog) |
| D8 | **Structured logging** | Phase 3 (pino) — pas de rush | Changer tous les `console.log` maintenant |

---

## Milestones

### M0 — Branche + dépendances (15 min)

- Créer `feature/securite-rgpd` depuis `main`
- `npm install express-rate-limit @types/express-rate-limit` dans `backend/`
- Vérifier que `backend/package.json` a la dépendance
- Rappel conventions : imports `.js` (NodeNext), Zod, requêtes préparées, `noUnusedLocals`

### M1 — Rate limiting global + auth (backend)

Fichiers : `backend/src/middleware/rateLimit.ts` (NOUVEAU), `backend/src/index.ts`, `backend/src/routes/auth.ts`

1. **`middleware/rateLimit.ts`** (NOUVEAU) :
   - `globalLimiter` : 100 req / 15 min / IP
   - `authLimiter` : 5 req / 15 min / IP (login)
   - `registerLimiter` : 3 req / 60 min / IP

2. **`index.ts`** (modification) :
   - Import `globalLimiter`
   - `app.use(globalLimiter)` avant les routes
   - `app.use('/api/auth/login', authLimiter)` (après le global, avant les routes)
   - `app.use('/api/auth/register', registerLimiter)`

3. **`routes/auth.ts`** (aucune modification — le rate limiting est dans le middleware)

Vérification : `cd backend && npm run typecheck`

### M2 — Chiffrement des clés sensibles (backend)

Fichiers : `backend/src/services/crypto.ts` (NOUVEAU), `backend/src/services/settings.ts`, `backend/src/routes/admin.ts`

1. **`services/crypto.ts`** (NOUVEAU) :
   - `encrypt(plaintext): string` — AES-256-GCM, retourne `enc:iv:ciphertext:tag`
   - `decrypt(ciphertext): string` — détecte `enc:` prefix, sinon retourne tel quel
   - `isEncrypted(value): boolean` — vérifie le prefix `enc:`
   - Clé via `DATA_ENCRYPTION_KEY` env (hex, 32 bytes) — si absente, pas de chiffrement (dev mode)

2. **`services/settings.ts`** (modification) :
   - `setSetting()` : chiffrer les clés sensibles avant upsert (`smtp_pass`, `kpay_password`, `kpay_webhook_secret`)
   - `getSetting()` : déchiffrer les clés sensibles après lecture
   - Liste des clés à chiffrer : `SENSITIVE_KEYS = ['smtp_pass', 'kpay_password', 'kpay_webhook_secret']`

3. **`routes/admin.ts`** (modification) :
   - `POST /providers` et `PATCH /providers/:id` : chiffrer `api_key` avant INSERT/UPDATE
   - `GET /providers` : déchiffrer `api_key` avant retour (ou masquer, comme aujourd'hui)

4. **Migration** : pas de migration nécessaire — les valeurs existantes (non chiffrées) passent telles quelles via `decrypt()` qui détecte l'absence de prefix `enc:`.

Vérification : `cd backend && npm run typecheck` + test manuel (créer un provider, vérifier que l'api_key est chiffrée en DB)

### M3 — Endpoints RGPD (backend)

Fichiers : `backend/src/routes/user.ts` (NOUVEAU), `backend/src/index.ts`, `backend/src/db.ts`

1. **`routes/user.ts`** (NOUVEAU) :
   - `DELETE /api/user/account` : `requireAuth`, transaction complète :
     - Supprimer documents + versions (CASCADE)
     - Supprimer transactions
     - Supprimer payment_orders
     - Supprimer notifications
     - Supprimer deliveries
     - Supprimer rework_refusals
     - Supprimer le compte
     - Logger l'action
   - `GET /api/user/export` : `requireAuth`, retourne JSON structuré :
     - `user` (sans password_hash)
     - `profile`
     - `documents` (tous, avec contenu)
     - `transactions`
     - `payments` (sans phone_number pour la vie privée)

2. **`index.ts`** (modification) :
   - Monter `user` router sous `/api/user`

3. **`db.ts`** : aucune modification (CASCADE déjà en place pour documents, versions, deliveries)

Vérification : `cd backend && npm run typecheck`

### M4 — Atomicité débit crédits (backend)

Fichiers : `backend/src/services/credits.ts`, `backend/src/routes/documents.ts`

1. **`services/credits.ts`** (modification) :
   - Nouvelle fonction `debitUserAtomic(userId, amount, description): boolean`
     - Transaction SQLite : check solde + debit + insert transaction
     - Retourne `true` si succès, `false` si solde insuffisant
     - L'ancienne `debitUser()` reste pour les cas où le solde est déjà vérifié

2. **`routes/documents.ts`** (modification) :
   - `POST /:id/generate` : remplacer `hasSufficientCredits() + debitUser()` par `debitUserAtomic()`
   - `POST /:id/rework` : idem
   - Si `debitUserAtomic()` retourne `false` → 402 « Crédits insuffisants »

Vérification : `cd backend && npm run typecheck`

### M5 — Script de tests sécurité

Fichier : `backend/scripts/verifySecurity.ts` (NOUVEAU)

Cas de test (fixtures : users, providers, settings) :
1. `encrypt('test')` commence par `enc:`
2. `decrypt(encrypt('test'))` === `'test'`
3. `decrypt('plaintext')` === `'plaintext'` (backward-compat)
4. `isEncrypted(encrypt('test'))` === `true`
5. `isEncrypted('plaintext')` === `false`
6. `debitUserAtomic(user, 5, 'test')` avec solde suffisant → `true`, solde diminué
7. `debitUserAtomic(user, 999999, 'test')` avec solde insuffisant → `false`, solde inchangé
8. `setSetting('smtp_pass', 'secret')` puis `getSetting('smtp_pass')` === `'secret'`
9. Valeur SMTP chiffrée en DB : `SELECT value FROM settings WHERE key='smtp_pass'` commence par `enc:`
10. Export de données contient `user`, `profile`, `documents`, `transactions`
11. Suppression de compte : documents supprimés, compte supprimé, `getBalance()` retourne 0

Vérification : `cd backend && npx tsx scripts/verifySecurity.ts` (cible : 11/11)

### M6 — Documentation + cleanup

Fichiers : `AGENT.md`, `ROADMAP.md`

1. **`AGENT.md`** : ajouter section « Sécurité & RGPD » :
   - Rate limiting (`express-rate-limit`)
   - Chiffrement clés sensibles (`services/crypto.ts`)
   - Endpoints RGPD (DELETE /account, GET /export)
   - Atomicité débit (`debitUserAtomic`)
   - Script `verifySecurity.ts`

2. **`ROADMAP.md`** : ajouter section « Sécurité Phase 1 » comme implémentée

Vérification : typechecks + démarrage serveur + `verifySecurity.ts` 11/11

---

## Architecture (diagramme)

```
Frontend
  │
  ├── Login/Register
  │     └── express-rate-limit (authLimiter: 5/15min)
  │
  ├── Toutes les routes
  │     └── express-rate-limit (globalLimiter: 100/15min)
  │
  ├── DELETE /api/user/account ──→ Transaction complète suppression
  │
  ├── GET /api/user/export ──→ JSON structuré
  │
  └── POST /api/payments/initiate
        └── debitUserAtomic() ──→ Transaction { check + debit + log }

Backend
  │
  ├── middleware/rateLimit.ts
  │     ├── globalLimiter (100/15min/IP)
  │     ├── authLimiter (5/15min/IP)
  │     └── registerLimiter (3/60min/IP)
  │
  ├── services/crypto.ts
  │     ├── encrypt(plaintext) → enc:iv:ciphertext:tag
  │     ├── decrypt(ciphertext) → plaintext
  │     └── isEncrypted(value) → boolean
  │
  ├── services/credits.ts
  │     └── debitUserAtomic(userId, amount, desc) → boolean
  │
  └── routes/user.ts
        ├── DELETE /account → transaction suppression complète
        └── GET /export → JSON structuré
```

---

## Registre d'erreurs (Section 2)

| Codepath | Erreur | Exception | Rescue | User voit |
|---|---|---|---|---|
| Rate limit login | >5 tentatives/15min | — | 429 | « Trop de tentatives. Réessayez dans 15 minutes. » |
| Rate limit register | >3 comptes/heure | — | 429 | « Trop de créations de comptes. Réessayez plus tard. » |
| Rate limit global | >100 req/15min | — | 429 | « Trop de requêtes. Réessayez dans 15 minutes. » |
| Chiffrement | Clé `DATA_ENCRYPTION_KEY` absente | — | Pas de chiffrement (dev) | — (transparent) |
| Chiffrement | Valeur déjà chiffrée | — | `isEncrypted()` détecte | — (transparent) |
| Suppression compte | Documents cascade supprimés | `SqliteError` | Rollback | « Erreur lors de la suppression » |
| Suppression compte | Autre user non trouvé | — | 404 | « Utilisateur introuvable » |
| Export données | User non trouvé | — | 404 | « Utilisateur introuvable » |
| Atomicité débit | Solde insuffisant | — | Retourne `false` | « Crédits insuffisants » |
| Atomicité débit | DB indisponible | `SqliteError` | Transaction rollback | « Erreur interne » |

Aucun CRITICAL GAP : tout chemin d'erreur est rescué avec feedback utilisateur.

---

## Modes de défaillance (registre)

| Codepath | Failure | Rescued? | Test? | User voit | Loggé? |
|---|---|---|---|---|---|
| Rate limiter | IP partagée (NAT) | Oui (limites generosas) | Oui (M5) | 429 + message | Oui |
| Clé chiffrement absente | Dev mode | Oui (D2) | Oui (cas 3) | Transparent | Non requis |
| DB pendant suppression | Transaction rollback | Oui | Oui (cas 9) | « Erreur » | Oui |
| Double debit crédits | Atomicité SQLite | Oui (D5) | Oui (cas 6-7) | « Insuffisants » | Oui |
| Export gros volume | Mémoire | Oui (JSON stream) | Non requis | Timeout possible | Non requis |
| Cookie HttpNon-le navigateur supporte pas les cookies | Fallback header | Oui (D6) | Non requis | Session perdue | Non requis |

---

## Tests — ambition

- **Test de 30 min** : `verifySecurity.ts` 11/11 + typechecks → confiance de shipper.
- **Test hostile** : brute-force login → 429. Suppression avec documents actifs → cascade OK. Débit concurrent → 1 seul succès.
- **Flakiness** : aucune (fonctions pures dans les tests, pas de réseau).
- **Pyramide** : unitaires (crypto, debitAtomic), intégration API (smoke curl M3), E2E absent (projet sans suite E2E).

---

## Déploiement & rollback

1. Branche `feature/securite-rgpd` → merge dans `main`
2. `npm install express-rate-limit` → déployer backend
3. Backend : `rateLimit.ts`, `crypto.ts`, `user.ts`, `credits.ts` modifié → déployer
4. **Post-deploy** : vérifier `verifySecurity.ts`, rate limiting (curl 6× login → 429), export de données
5. **Rollback** : 
   - Rate limiting : supprimer les 3 lignes de `app.use()` dans `index.ts`
   - Chiffrement : `decrypt()` retourne la valeur telle quelle si pas de prefix `enc:`
   - RGPD : supprimer `routes/user.ts` + 1 ligne de montage dans `index.ts`
   - Atomicité : revenir à `hasSufficientCredits() + debitUser()` (les 2 fonctions restent)

---

## Hors périmètre (déféré)

- **Migration JWT → cookie HttpOnly** — Phase 2
- **Audit logging structuré** — Phase 2
- **Timeout appels IA** — Phase 2
- **Rétention données** — Phase 2
- **Documentation DPA** — Phase 2
- **SQLCipher** — Phase 3
- **Structured logging (pino)** — Phase 3
- **Pentest externe** — Phase 3

---

## Ce qui existe déjà (réutilisé)

- `services/credits.ts` : `creditUser`, `debitUser`, `getBalance`, `listTransactions` — `debitUserAtomic` s'ajoute
- `services/settings.ts` : `getSetting`, `setSetting` — modifié pour le chiffrement transparent
- `routes/auth.ts` : routes existantes intactes — rate limiting ajouté via middleware
- `middleware/auth.ts` : `requireAuth`, `requireAdmin` — réutilisés pour les nouveaux endpoints
- `db.ts` : CASCADE déjà en place pour documents/versions/deliveries
- Pattern `verifyPayment.ts` : pour les tests (`verifySecurity.ts`)
- Pattern `routes/payments.ts` : pour la structure des nouvelles routes
- `Modal`, `Button` (UI kit) : pour les futurs composants RGPD (Phase 2 frontend)

---

## Definition of done (Phase 1)

1. `verifySecurity.ts` 11/11 et typechecks backend + frontend verts ;
2. Rate limiting fonctionnel (curl brute-force → 429) ;
3. Clés API chiffrées en DB (vérifiable via SQL) ;
4. `DELETE /api/user/account` fonctionnel (suppression complète) ;
5. `GET /api/user/export` fonctionnel (JSON structuré) ;
6. `debitUserAtomic()` atomique (test concurrent) ;
7. `AGENT.md` et `ROADMAP.md` à jour ;
8. Le code existant fonctionne identiquement (backward-compatible).
