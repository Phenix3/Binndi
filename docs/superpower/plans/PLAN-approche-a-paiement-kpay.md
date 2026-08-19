# PLAN: Paiement réel — intégration K-PAY (Approche A, Mobile Money)

Statut : PRÊT POUR EXÉCUTION · Branche cible : `feature/approche-a-kpay` · Base : `main`
Spec de référence : `docs/superpower/specs/SPEC-approche-a-paiement-kpay.md`
Mode de revue : **SELECTIVE EXPANSION** — scope de la spec conservé + durcissements issus du brainstorm.

---

## Décisions de revue (prises dans ce plan, réversibles)

| # | Décision | Choix | Alternative |
|---|---|---|---|
| D1 | **Provider unique** | K-PAY comme seul provider (agrège Orange, MTN, Airtel, M-Pesa). Pas d'adaptateurs séparés. | 3+ adaptateurs code-maison |
| D2 | **Mode dual** | `payment_mode` : `sandbox` (simulation existante) / `live` (K-PAY). Coexistence — le frontend choisit l'endpoint. | Remplacer la simulation |
| D3 | **Expiration** | `payment_orders` expire après **15 minutes** (configurable). Sweep périodique met à jour les `pending` expirés en `cancelled`. | Pas d'expiration |
| D4 | **Frais** | Les 5% K-PAY sont **absorbés** dans le MVP. Le prix affiché = prix payé. Pas de surcoût utilisateur. | Refacturer au client |
| D5 | **Fail-open** | Erreur K-PAY lors de l'initiate → retourner l'erreur au frontend (pas de crash). Erreur webhook → log + retry. Le crédit n'est JAMAIS crédité sans webhook vérifié. | Fail-closed |
| D6 | **Webhook atomicité** | Crédit + update statut dans une **seule transaction SQLite**. Si une partie échoue, tout est annulé. | Transactions séparées |
| D7 | **Masking téléphone** | Le numéro de téléphone est masqué dans les logs et l'admin (derniers 4 chiffres visibles). | Numéro complet |
| D8 | **Polling timeout** | Le frontend poll pendant **5 minutes** max (100 requêtes × 3s). Après, afficher « Vérifiez votre compte » avec lien retry. | Polling illimité |

---

## Milestones

### M0 — Branche + conventions (10 min)

- Créer `feature/approche-a-kpay` depuis `main` (déjà fait).
- Rappel conventions : imports backend avec extension `.js` (NodeNext), Zod pour toutes les entrées, réponses `{ error }` en français, requêtes préparées better-sqlite3, `noUnusedLocals`/`noUnusedParameters` frontend.

### M1 — Fondations données + service paiement pur (backend)

Fichiers : `backend/src/db.ts`, `backend/src/types.ts`, `backend/src/services/payment.ts` (NOUVEAU)

1. **`db.ts`** :
   - Table `payment_orders` (DDL spec §1) + 4 index (`kpay_payment_id`, `user_id`, `status`, `created_at`)
   - Migrations additives via `columnExists` : aucune colonne à ajouter (table nouvelle)
   - Seed settings : `payment_mode=sandbox`, `kpay_enabled=0`, `kpay_default_provider=auto`

2. **`types.ts`** (backend) :
   - `PaymentInitiateRequest { userId, packageId, phoneNumber, customerName? }`
   - `PaymentInitiateResponse { orderId, kpayPaymentId, status, paymentUrl?, ussdCode?, amount, currency }`
   - `PaymentStatus { orderId, status, kpayPaymentId, amount, currency, paidAt? }`
   - `KpayWebhookPayload { id, status, amount, currency, customer, metadata?, created_at, updated_at }`

3. **`payment.ts`** — fonctions pures + DB :
   - `resolveProvider(currency, phoneNumber): string` — mapping devise → provider K-PAY (XAF→orange_cmr, XOF→orange_sen, KES→airtel_ke, UGX→mtn_uga, RWF→airtel_rwa, CDF→vodacom_cdf, SLE→orange_sle, ZMW→airtel_zmb)
   - `verifyKpaySignature(payload, signature, secret): boolean` — HMAC-SHA256, `timingSafeEqual`
   - `initiatePayment(req): Promise<PaymentInitiateResponse>` — validate package, create order, call K-PAY API, store `kpay_payment_id`
   - `handleKpayWebhook(payload, signature): Promise<{ handled, orderId }>` — verify signature, idempotence, transaction atomique (credit + update)
   - `getPaymentStatus(orderId, userId): PaymentStatus | null`
   - `expirePendingPayments(): number` — sweep des `pending` > 15 min → `cancelled` (appelé périodiquement)
   - `maskPhone(phone): string` — masque le téléphone pour les logs (`+237****0000`)

4. **K-PAY client** : `callKpayApi(method, path, body?): Promise<unknown>` — wrapper fetch avec Bearer token, gestion d'erreurs, timeout 10s.

Vérification : `npm --prefix backend run typecheck`.

### M2 — Tests du service paiement (TDD, écrits en premier)

Fichier : `backend/scripts/verifyPayment.ts` (NOUVEAU) — pattern `verifyConformity.ts`, sans clé K-PAY.

Cas (fixtures : 3 packages, 3 users, settings sandbox) :
1. `resolveProvider('XAF', '+237690000000')` → `orange_cmr`
2. `resolveProvider('KES', '+254700000000')` → `airtel_ke`
3. `resolveProvider('XOF', '+221770000000')` → `orange_sen`
4. `resolveProvider('UGX', '+256700000000')` → `mtn_uga`
5. `resolveProvider('RWF', '+250700000000')` → `airtel_rwa`
6. `resolveProvider('XAF', '+1234')` → fallback premier provider pour XAF
7. `verifyKpaySignature(payload, validHmac, secret)` → `true`
8. `verifyKpaySignature(payload, 'invalid', secret)` → `false`
9. `verifyKpaySignature('', '', '')` → `false`
10. `maskPhone('+237690001234')` → `+237****1234`
11. `maskPhone('0690001234')` → `****1234`
12. Double webhook idempotent : 1er `handled=true`, 2e `handled=false` (même `kpay_payment_id`)
13. Webhook failed → pas de crédit, statut `failed`
14. Webhook succeeded → crédit correct, statut `succeeded`, `paid_at` rempli
15. Webhook avec signature invalide → rejeté, pas de traitement

Vérification : `cd backend && npx tsx scripts/verifyPayment.ts` (15/15) + `npm --prefix backend run typecheck`.

### M3 — Routes backend + intégration credits

Fichiers : `backend/src/routes/payments.ts` (NOUVEAU), `backend/src/routes/credits.ts`, `backend/src/index.ts`

1. **`routes/payments.ts`** :
   - `POST /api/payments/initiate` : Zod `{ package_id, phone_number, customer_name? }`, `requireAuth`, appelle `initiatePayment()`, retourne `payment_url` ou `ussd_code`
   - `GET /api/payments/:id/status` : `requireAuth`, vérifie `user_id`, retourne `getPaymentStatus()`
   - `POST /api/payments/webhook/kpay` : **aucune auth** (webhook externe), lit le body brut, appelle `handleKpayWebhook()`, retourne `{ ok: true }`
   - Rate limiting : `initiate` → 5/min/user (middleware simple en mémoire)

2. **`routes/credits.ts`** (modification) :
   - `POST /api/credits/purchase` : si `payment_mode === 'live'` → retourner `400 { error: "Utilisez /api/payments/initiate pour les paiements réels" }`
   - Si `sandbox` → comportement actuel inchangé

3. **`index.ts`** (montage) :
   - Monter `payments` router sous `/api/payments`
   - Ajouter sweep `expirePendingPayments()` au démarrage + toutes les 5 min (pattern `sweepGraceExpirations`)

4. **Admin routes** (dans `routes/admin.ts`) :
   - `GET /api/admin/payments` : liste des paiements avec filtres `?status=&user_id=&from=&to=`
   - `GET /api/admin/payments/stats` : `total_collected`, `success_rate`, `by_country`, `by_provider`

Vérification : `npm --prefix backend run typecheck` + smoke curl (initiate sandbox, status, webhook simulé).

### M4 — Frontend : composants de paiement

Fichiers : `frontend/src/lib/types.ts`, `frontend/src/pages/Pricing.tsx`, `frontend/src/components/payment/` (NOUVEAU dossier)

1. **Types** : miroir backend (`PaymentInitiateResponse`, `PaymentStatus`)

2. **`PaymentModal.tsx`** (NOUVEAU) :
   - Modal (réutilise composant `Modal` existant) avec :
     - Récapitulatif : pack, montant, devise
     - Input téléphone (pré-rempli depuis `user.profile.phone` si disponible)
     - Select provider (filtré par pays de l'utilisateur, défaut : premier disponible)
     - Bouton « Payer X XX X FCFA »
   - Appelle `POST /api/payments/initiate`
   - Sur succès : passe à `PaymentWaiting`

3. **`PaymentWaiting.tsx`** (NOUVEAU) :
   - Si `paymentUrl` : iframe ou lien vers K-PAY
   - Si `ussdCode` : affiche «Composez *XXX# sur votre téléphone» avec bouton copier
   - Polling `GET /api/payments/:id/status` toutes les 3 secondes
   - Compteur temps réel (0:00 → 15:00)
   - Timeout après 5 min (D8) : « Vérifiez votre compte ou réessayez »
   - Annulation possible → `cancelled`

4. **`PaymentResult.tsx`** (NOUVEAU) :
   - Succès : icône vert + « Paiement réussi ! X crédits ajoutés à votre compte. » + bouton « Commencer »
   - Échec : icône rouge + raison + bouton « Réessayer »
   - Timeout : icône ambre + « Vérifiez votre téléphone ou réessayez plus tard. »

5. **`Pricing.tsx`** (modification) :
   - Le bouton « Acheter » ouvre `PaymentModal` au lieu de `buy()` direct
   - Si `payment_mode === 'sandbox'` : ancien flow (simulation) conservé
   - Si `payment_mode === 'live'` : nouveau flow K-PAY

6. **`App.tsx`** : aucune nouvelle route (le flow est dans des modales)

Vérification : `npm --prefix frontend run lint` + smoke UI manuel (modal, attente, résultat).

### M5 — Settings admin + configuration K-PAY

Fichiers : `frontend/src/pages/admin/AdminSettings.tsx`, `frontend/src/locales/fr.json`, `frontend/src/locales/en.json`, `backend/src/routes/admin.ts`

1. **AdminSettings.tsx** : nouvelle section « Paiement (K-PAY) » :
   - Toggle `kpay_enabled` (0/1)
   - Sélecteur `payment_mode` (sandbox/live)
   - Input `kpay_api_key` (type password, masqué, jamais renvoyé par l'API)
   - Input `kpay_webhook_secret` (type password, masqué)
   - Sélecteur `kpay_default_provider` (auto + liste des providers K-PAY)
   - Bouton « Tester la connexion » (appelle `GET /api/admin/payments/stats` — si OK, la connexion marche)

2. **AdminPayments.tsx** (NOUVEAU) :
   - Table des paiements avec colonnes : ID, Utilisateur, Pack, Montant, Provider, Statut, Date
   - Filtres : statut (tous/pending/succeeded/failed), date range
   - Lien dans `AdminLayout.tsx` (icône `CreditCard`)
   - Route `/admin/payments` dans `App.tsx`

3. **AdminOverview.tsx** : ajouter carte « Paiements » :
   - Total encaissé (30 derniers jours)
   - Taux de succès
   - Nombre de paiements en attente

4. **Locales** : clés `admin.payments.*`, `payment.*`, `pricing.*` (fr/en)

Vérification : `npm --prefix frontend run lint` + smoke UI (admin settings, admin payments, overview).

### M6 — Seed démo + documentation + cleanup

Fichiers : `AGENT.md`, `ROADMAP.md`

1. **AGENT.md** : ajouter section « Paiement (K-PAY) » :
   - Table `payment_orders`
   - Service `services/payment.ts`
   - Routes `routes/payments.ts`
   - Flow de paiement
   - Sécurité webhooks
   - Configuration admin
   - Vérifications : `verifyPayment.ts`

2. **ROADMAP.md** : cocher Approche A comme « IMPLÉMENTÉE » dans la section Avancement.

3. **Seed** : settings par défaut (`payment_mode=sandbox`, `kpay_enabled=0`) déjà en M1.

Vérification : typechecks + démarrage serveur (seed sans erreur) + `verifyPayment.ts` 15/15.

---

## Architecture (diagramme)

```
  Pricing.tsx
      │
      ├── [sandbox] POST /api/credits/purchase → simulation → crédit immédiat
      │
      └── [live] POST /api/payments/initiate → K-PAY API → payment_order (pending)
                │                                         │
                │                          ┌──────────────┴──────────────┐
                │                          │  payment_url (carte)        │
                │                          │  OU ussd_code (mobile)     │
                │                          └──────────────┬──────────────┘
                │                                         │
                ▼                                         ▼
        PaymentWaiting.tsx ◄── GET /api/payments/:id/status (poll 3s)
                │
                │◄── POST /api/payments/webhook/kpay (webhook signé)
                │         │
                │         ▼
                │    handleKpayWebhook()
                │         │
                │         ├── signature invalide → rejeté (401)
                │         ├── doublon → ignored (idempotence)
                │         ├── succeeded → TRANSACTION { update order + creditUser }
                │         └── failed → update order (pas de crédit)
                │
                ▼
        PaymentResult.tsx (succès / échec / timeout)
                │
                ▼
        refreshUser() → crédits mis à jour
```

## Registre d'erreurs (Section 2)

| Codepath | Erreur | Exception | Rescue | User voit |
|---|---|---|---|---|
| `initiatePayment` | Package inexistant/inactif | — | 404 | « Pack introuvable » |
| `initiatePayment` | K-PAY API KO | `AiError`/fetch | 402 + log | « Service de paiement temporairement indisponible » |
| `initiatePayment` | Tél invalide | Zod | 400 | « Numéro de téléphone invalide » |
| `handleKpayWebhook` | Signature invalide | — | 401 (rejeté) | — (webhook ignoré) |
| `handleKpayWebhook` | Doublon | — | Ignoré (idempotence) | — |
| `handleKpayWebhook` | DB indisponible | `SqliteError` | Log + retry | Crédit retardé (K-PAY retry) |
| `handleKpayWebhook` | Transaction partielle | `SqliteError` | Rollback atomique (D6) | Crédit retardé (K-PAY retry) |
| `getPaymentStatus` | Commande inexistante | — | `null` | « Commande introuvable » |
| `getPaymentStatus` | Autre user | — | `null` | « Commande introuvable » |
| Polling frontend | Timeout 5 min | — | Affiche retry | « Vérifiez votre téléphone » |
| `expirePendingPayments` | Sweep rate | — | Log | Paiement annulé (trop vieux) |

Aucun CRITICAL GAP : tout chemin d'erreur est rescué avec feedback utilisateur.

## Modes de défaillance (registre)

| Codepath | Failure | Rescued? | Test? | User voit | Loggé? |
|---|---|---|---|---|---|
| K-PAY API down | Initiate échoue | Oui (D5) | Oui (cas 4) | Erreur + retry | Oui |
| Webhook perdu | K-PAY retry 3× | Oui (polling + retry) | Oui (cas 8) | Timeout + retry | Oui |
| Signature falsifiée | Sécurité | Oui (D5) | Oui (cas 7-9) | Rien (rejeté) | Oui |
| Double webhook | Idempotence | Oui (D5) | Oui (cas 12) | Rien (ignoré) | Oui |
| Transaction partielle | Rollback | Oui (D6) | Oui (cas 15) | Crédit retardé | Oui |
| Polling timeout | 5 min max | Oui (D8) | Oui | Message retry | Non requis |

## Tests — ambition

- **Test de 30 min** : `verifyPayment.ts` 15/15 + typechecks → confiance de shipper.
- **Test hostile** : signature falsifiée + double webhook + téléphone invalide + package inactif.
- **Chaos** : K-PAY API down pendant initiate → erreur propre. Webhook avec transaction partielle → rollback atomique.
- **Flakiness** : aucune (fonctions pures dans les tests, pas de réseau).
- **Pyramide** : unitaires (resolveProvider, verifySignature, maskPhone), intégration API (smoke curl M3), E2E absent (projet sans suite E2E).

## Déploiement & rollback

1. Migration `db.ts` (table `payment_orders` + settings) → déployer backend.
2. Backend : `payment.ts`, `routes/payments.ts`, modification `credits.ts`, sweep → déployer.
3. Frontend : types, `PaymentModal/Waiting/Result`, `Pricing.tsx`, admin → déployer.
4. **Post-deploy** : vérifier `verifyPayment.ts`, admin payments, un paiement sandbox end-to-end.
5. **Go live** : configurer clés K-PAY → `kpay_enabled=1` → `payment_mode=live`.
6. **Rollback** : `kpay_enabled=0` → le flow revient en mode simulation. Zéro downtime.

## Hors périmètre (déféré)

- **Partage WhatsApp** — phase 2.
- **PWA installable** — phase 2.
- **Stripe** comme fallback — phase 2.
- **Refund via K-PAY** — phase 3.
- **Paiements récurrents** — phase 3.
- **Multi-device / QR code** — phase 3.

## Ce qui existe déjà (réutilisé)

- `services/credits.ts` : `creditUser`, `getBalance`, `listTransactions` — inchangés, réutilisés.
- `routes/credits.ts` : simulation sandbox conservée, endpoint modifié.
- `services/settings.ts` : `getSetting`, `setSetting` — pour les config K-PAY.
- `services/mailer.ts` : pour les notifications de paiement (optionnel, phase 2).
- `Modal`, `Field`, `Button` (UI kit) : pour `PaymentModal`.
- `formatMoney` (`lib/money.ts`) : pour afficher les montants.
- `useAuth` (`lib/store.tsx`) : pour `refreshUser()` après paiement.
- `api.*` (`lib/api.ts`) : pour les appels API côté frontend.
- Pattern `AdminSettings.tsx` : pour la config K-PAY.
- Pattern `verifyConformity.ts` : pour les tests scripts.

## Definition of done (Approche A)

1. `verifyPayment.ts` 15/15 et typechecks backend + frontend verts ;
2. Table `payment_orders` créée, settings seedés ;
3. Un paiement sandbox end-to-end : initiate → webhook → crédit → affichage ;
4. Admin : config K-PAY, liste paiements, stats overview ;
5. Le flow sandbox (simulation) reste fonctionnel ;
6. `AGENT.md` et `ROADMAP.md` à jour ;
7. Le mode live est activable par un toggle admin (pas de code à changer).
