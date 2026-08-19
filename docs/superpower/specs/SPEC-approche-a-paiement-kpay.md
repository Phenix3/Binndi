# SPEC: Paiement réel — intégration K-PAY (Approche A, Mobile Money)

Statut : PRÊTE POUR IMPLÉMENTATION · Branche cible : `feature/approche-a-kpay` · Auteur : revue CEO + brainstorm
Dépend de : ROADMAP.md (approche A) · Contexte : système de crédits simulé existant (`services/credits.ts`, `routes/credits.ts`)

## Overview

AfroDocs a un système de crédits entièrement fonctionnel (achat de packs, débit, remboursement, transactions) mais **aucun paiement réel** : `POST /api/credits/purchase` crédite immédiatement sans aucune intégration de paiement. Cette spec remplace la simulation par des **paiements réels via K-PAY**, un agrégateur pan-africain qui offre une API REST unique couvrant Mobile Money (Orange, MTN, Airtel, M-Pesa), cartes Visa/Mastercard et portefeuilles internationaux dans **12 pays africains** (Bénin, Cameroun, Côte d'Ivoire, Congo, Congo-Brazzaville, Gabon, Kenya, Rwanda, Sénégal, Sierra Leone, Ouganda, Zambie).

Principe directeur : **un seul provider (K-PAY) au lieu de 3 adaptateurs séparés**. K-PAY agrège déjà les opérateurs locaux (Orange, MTN, Airtel, M-Pesa) — coder des adaptateurs séparés serait du travail en double.

## Problem Statement

- **Aujourd'hui** : `POST /api/credits/purchase` créditent l'utilisateur instantanément sans paiement. Le ROADMAP note explicitement « La monétisation est simulée — aucun paiement réel » comme faiblesse critique.
- **Impact** : Impossible de lancer en production — chaque achat est gratuit. Le projet ne peut pas boucler la boucle de revenus.
- **Contrainte terrain** : Le paiement en Afrique = **Mobile Money**, pas carte. Les utilisateurs cibles (Afrique francophone, Centrale, Ouest, Est) paient via Orange Money, MTN MoMo, Wave, M-Pesa — pas via Stripe/Card.
- **Solution** : K-PAY offre une API REST documentée, sandbox gratuit, webhooks signés, et couvre déjà les 12 pays et opérateurs pertinents. Une seule intégration remplace 3+ adaptateurs.

## Goals

1. **Paiement réel** : l'utilisateur paie un pack de crédits via Mobile Money (ou carte) et les crédits ne sont crédités qu'après confirmation du provider.
2. **Flow complet** : initiate → redirect/USSD → webhook → vérification → crédit. Idempotent et résilient.
3. **Sécurité** : webhooks signés (HMAC-SHA256), idempotence, vérification serveur, audit trail complet.
4. **12 pays** : Orange Money (Cameroun, Sénégal, Côte d'Ivoire…), MTN MoMo (Cameroun, Côte d'Ivoire, Ouganda…), Airtel (Kenya, Rwanda, Zambie…), M-Pesa (Congo DR).
5. **Admin** : configuration des clés K-PAY, activation/désactivation, historique des paiements.
6. **Frontend** : sélection du provider/payeur, saisie du numéro de téléphone, polling de statut, messages d'erreur clairs.
7. **Backward-compatible** : le flow de simulation existant reste disponible en mode sandbox/développement (réglage `payment_mode`).

## Non-Goals

- **Stripe** : pas de Stripe pour ce MVP — K-PAY couvre déjà les cartes. Possible en phase 2.
- **Partage WhatsApp** : mentionné dans le ROADMAP comme partie de l'approche A mais déferré ici — focus sur le paiement uniquement.
- **PWA installable** : déferré — le paiement fonctionne sans PWA.
- **Refund automatique via K-PAY** : les remboursements restent gérés côté AfroDocs (crédit de compteur, pas de retour d'argent via le provider).
- **Abonnements/récurrent** : pas de paiement récurrent, uniquement des achats ponctuels.
- **Multi-device payment** : un seul device, flow synchrone.

## User Stories

- **En tant qu'utilisateur camerounais**, je choisis un pack de crédits, je saisis mon numéro Orange Money, je reçois une demande de confirmation sur mon téléphone, je confirme, et mes crédits apparaissent dans mon compte.
- **En tant qu'utilisateur kenyan**, je paie via M-Pesa (Airtel) avec le même flow.
- **En tant qu'admin**, je configure les clés API K-PAY et je vois l'historique des paiements avec leur statut (en attente, réussi, échoué).
- **En tant qu'admin**, je peux basculer en mode « simulation » pour les tests sans vrai argent.
- **En tant que développeur**, je peux tester le flow complet en sandbox K-PAY sans clé de production.

## Technical Details

### Architecture (diagramme)

```
┌─────────────────────────────────────────────────────────────────────┐
│                     Frontend (Pricing.tsx)                          │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │  Sélection pack → Saisie téléphone → Paiement → Confirmation│   │
│  └──────────────────────────┬───────────────────────────────────┘   │
│                             │                                       │
│              POST /api/payments/initiate                            │
│              GET  /api/payments/:id/status                          │
└─────────────────────────────┼───────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     Backend (routes/payments.ts)                     │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │  initiatePayment() → K-PAY API → payment_order (pending)    │   │
│  │  handleWebhook()   → vérif signature → crédit si succeeded  │   │
│  │  getStatus()       → retourne le statut actuel              │   │
│  └──────────────────────────┬───────────────────────────────────┘   │
│                             │                                       │
│              POST https://api.k-pay.app/v1/payments                 │
│              POST /api/payments/webhook/kpay (webhook signé)       │
└─────────────────────────────┼───────────────────────────────────────┘
                              │
                              ▼
┌─────────────────────────────────────────────────────────────────────┐
│                     K-PAY API                                       │
│  ┌──────────────────────────────────────────────────────────────┐   │
│  │  Mobile Money (Orange, MTN, Airtel, M-Pesa)                 │   │
│  │  Cartes (Visa, Mastercard, Amex)                            │   │
│  │  Portefeuilles (PayPal, Apple Pay, Google Pay)              │   │
│  └──────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
```

### 1. Data model (`backend/src/db.ts`, migrations additives via `columnExists`)

```sql
CREATE TABLE IF NOT EXISTS payment_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  package_id INTEGER NOT NULL,
  
  -- K-PAY identifiers
  kpay_payment_id TEXT UNIQUE,           -- ID retourné par K-PAY (ex: "pay_8x2kMobileMoney")
  kpay_provider TEXT,                    -- provider K-PAY (ex: "orange_cmr", "mtn_civ", "airtel_ke")
  
  -- Montant
  amount REAL NOT NULL,                  -- montant dans la devise locale
  currency TEXT NOT NULL,                -- XAF, XOF, KES, UGX, etc.
  
  -- Payeur
  phone_number TEXT,                     -- numéro Mobile Money
  customer_name TEXT,                    -- nom du payeur (optionnel)
  
  -- Statut
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'succeeded', 'failed', 'cancelled')),
  
  -- Webhook audit
  webhook_received_at TEXT,              -- datetime du 1er webhook reçu
  webhook_payload TEXT,                  -- JSON brut du webhook pour audit
  
  -- Métadonnées
  metadata TEXT NOT NULL DEFAULT '{}',   -- JSON libre (ex: { error_message: "..." })
  
  -- Timestamps
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,                          -- datetime quand status passé à 'succeeded'
  
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (package_id) REFERENCES credit_packages(id)
);

CREATE INDEX IF NOT EXISTS idx_payment_orders_kpay_id ON payment_orders(kpay_payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_user ON payment_orders(user_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_status ON payment_orders(status);
CREATE INDEX IF NOT EXISTS idx_payment_orders_created ON payment_orders(created_at);
```

**Migrations additives** (sur `settings` existant via upsert) :
- `payment_mode` : `sandbox` | `live` (défaut : `sandbox`)
- `kpay_api_key` : clé API K-PAY (sandbox ou live)
- `kpay_webhook_secret` : secret pour vérifier les webhooks signés
- `kpay_enabled` : 0/1 (défaut : 0)

### 2. Service paiement — `backend/src/services/payment.ts` (NOUVEAU)

**Types :**

```ts
interface PaymentInitiateRequest {
  userId: number;
  packageId: number;
  phoneNumber: string;
  customerName?: string;
}

interface PaymentInitiateResponse {
  orderId: number;
  kpayPaymentId: string;
  status: 'pending' | 'redirect' | 'ussd';
  paymentUrl?: string;     // URL de redirection (carte)
  ussdCode?: string;       // Code USSD (Mobile Money)
  amount: number;
  currency: string;
}

interface PaymentStatus {
  orderId: number;
  status: 'pending' | 'processing' | 'succeeded' | 'failed' | 'cancelled';
  kpayPaymentId: string;
  amount: number;
  currency: string;
  paidAt?: string;
}

interface KpayWebhookPayload {
  id: string;                    // payment ID K-PAY
  status: string;                // 'succeeded' | 'failed' | 'cancelled'
  amount: number;
  currency: string;
  customer: { phone?: string; name?: string };
  metadata?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}
```

**Fonctions :**

- `initiatePayment(req: PaymentInitiateRequest): Promise<PaymentInitiateResponse>`
  1. Valider que le package existe et est actif (`credit_packages WHERE id=? AND is_active=1`)
  2. Vérifier le solde n'est pas requis (l'utilisateur PAIE, pas un débit)
  3. Créer un `payment_orders` (statut: `pending`)
  4. Appeler K-PAY API : `POST https://api.k-pay.app/v1/payments`
     ```json
     {
       "amount": pkg.price,
       "currency": settings.currency,       // XAF, XOF, KES...
       "provider": resolveProvider(settings.currency, phoneNumber),
       "customer": phoneNumber,
       "metadata": { "order_id": paymentOrder.id, "user_id": userId, "package_id": packageId }
     }
     ```
  5. K-PAY retourne `{ id, status, payment_url, ussd_code }`
  6. Mettre à jour `payment_orders` avec `kpay_payment_id`
  7. Retourner la réponse au frontend

- `handleKpayWebhook(payload: string, signature: string): Promise<{ handled: boolean; orderId: number }>`
  1. **Vérifier la signature** HMAC-SHA256 (CRITIQUE — ne jamais ignorer)
  2. Parser le payload JSON
  3. Trouver le `payment_order` par `kpay_payment_id`
  4. **Idempotence** : si `status` est déjà `succeeded` ou `failed`, retourner `handled: false`
  5. Si `status === 'succeeded'` → dans une TRANSACTION :
     - Mettre à jour `payment_orders` (status: `succeeded`, `paid_at`, `webhook_received_at`, `webhook_payload`)
     - Appeler `creditUser(userId, pkg.credits, 'purchase', description, kpayPaymentId)`
  6. Si `status === 'failed'` ou `'cancelled'` → mettre à jour `payment_orders` (status: `failed`/`cancelled`, metadata avec raison)
  7. Retourner `{ handled: true, orderId }`

- `getPaymentStatus(orderId: number, userId: number): PaymentStatus | null`
  1. Requête `payment_orders WHERE id=? AND user_id=?`
  2. Retourner le statut (polling côté frontend)

- `resolveProvider(currency: string, phoneNumber: string): string`
  1. Mapping devise → provider K-PAY par défaut (XAF → `orange_cmr`, XOF → `orange_sen`, KES → `airtel_ke`…)
  2. Si le numéro correspond à un opérateur spécifique, utiliser ce provider
  3. Fallback : premier provider disponible pour la devise

### 3. Routes — `backend/src/routes/payments.ts` (NOUVEAU)

| Méthode | Route | Auth | Corps | Comportement |
|---------|-------|------|-------|-------------|
| `POST` | `/api/payments/initiate` | `requireAuth` | `{ package_id, phone_number, customer_name? }` | Crée un `payment_order` et appelle K-PAY. Retourne `payment_url` ou `ussd_code`. |
| `GET` | `/api/payments/:id/status` | `requireAuth` | — | Retourne le statut du paiement. Vérifie que `user_id` correspond. |
| `POST` | `/api/payments/webhook/kpay` | **Aucune** (signature vérifiée) | Payload brut K-PAY | Reçoit le webhook, vérifie la signature, crédite si succès. |
| `GET` | `/api/admin/payments` | `requireAdmin` | — | Liste des paiements (filtres: status, user_id, date). |
| `GET` | `/api/admin/payments/stats` | `requireAdmin` | — | Stats: total encaissé, taux de succès, par pays/provider. |

**Validation Zod :**
- `initiate` : `{ package_id: z.number().int().positive(), phone_number: z.string().min(8).max(20), customer_name: z.string().max(100).optional() }`
- `webhook` : payload brut (pas de Zod — on vérifie la signature K-PAY d'abord)

**Réponses d'erreur :**
- `400` : package invalide, téléphone invalide
- `401` : non authentifié
- `404` : commande introuvable
- `409` : commande déjà traitée (doublon webhook)
- `402` : erreur K-PAY (mauvaise clé, provider indisponible)
- `500` : erreur interne

### 4. Intégration avec `routes/credits.ts`

L'endpoint `POST /api/credits/purchase` existant est **conservé** en mode simulation (pour les tests sandbox et le développement). La nouvelle route `POST /api/payments/initiate` est le **vrai** point d'entrée pour la production.

Coexistence :
- `payment_mode === 'sandbox'` → `POST /api/credits/purchase` fonctionne comme aujourd'hui (simulation)
- `payment_mode === 'live'` → `POST /api/credits/purchase` retourne `400` avec message « Utilisez /api/payments/initiate »
- Les deux modes coexistent : le frontend choisit le bon endpoint selon `payment_mode`

### 5. Configuration admin

**Table `settings` (key/value) :**

| Clé | Défaut | Description |
|-----|--------|-------------|
| `payment_mode` | `sandbox` | `sandbox` (simulation) ou `live` (paiement réel) |
| `kpay_api_key` | — | Clé API K-PAY (sandbox ou live) |
| `kpay_webhook_secret` | — | Secret pour vérifier les webhooks signés |
| `kpay_enabled` | `0` | 0/1 — activer le paiement réel |
| `kpay_default_provider` | `auto` | Provider par défaut si non résolu automatiquement |

**Admin UI** : Ajouter une section « Paiement (K-PAY) » dans `AdminSettings.tsx` :
- Toggle `kpay_enabled`
- Sélecteur `payment_mode` (sandbox/live)
- Champs `kpay_api_key` (masqué, jamais renvoyé) et `kpay_webhook_secret` (masqué)
- Sélecteur `kpay_default_provider`
- Bouton « Tester la connexion K-PAY » (appelle un endpoint de test)

### 6. Frontend — `frontend/src/pages/Pricing.tsx`

**Nouveau flow :**

```
1. Utilisateur clique « Acheter » sur un pack
2. Modal s'ouvre :
   - Affiche : montant, devise, pack
   - Input : numéro de téléphone (pré-rempli si profil)
   - Select : provider (Orange Money, MTN MoMo, Airtel, etc.) — filtré par pays
   - Bouton « Payer X XX X FCFA »
3. Clic → POST /api/payments/initiate
4. Si response.paymentUrl → rediriger vers K-PAY (iframe ou nouvelle fenêtre)
   Si response.ussdCode → afficher «Composez *XXX# sur votre téléphone»
5. Écran d'attente :
   - « En attente de votre paiement... »
   - Polling GET /api/payments/:id/status toutes les 3s
   - Compteur temps réel
6. Succès → message « Paiement réussi ! X crédits ajoutés » + refreshUser()
   Échec → message d'erreur + possibilité de réessayer
```

**Composants :**
- `PaymentModal.tsx` (NOUVEAU) : modal de saisie téléphone + provider
- `PaymentWaiting.tsx` (NOUVEAU) : écran d'attente avec polling
- `PaymentResult.tsx` (NOUVEAU) : résultat succès/échec

**Providers disponibles par pays :**

| Pays | Providers |
|------|-----------|
| Cameroun | Orange Money, MTN MoMo |
| Côte d'Ivoire | Orange Money, MTN MoMo |
| Sénégal | Orange Money, Free Money |
| Kenya | M-Pesa (Airtel) |
| Rwanda | Airtel Money, MTN MoMo |
| Ouganda | Airtel Money, MTN MoMo |
| Bénin | MTN MoMo, Moov Money |
| Congo DR | Vodacom M-Pesa, Airtel, Orange |
| Gabon | Airtel Money |
| Congo | Airtel Money, MTN MoMo |
| Sierra Leone | Orange Money |
| Zambie | Airtel Money, MTN MoMo, Zamtel |

### 7. Sécurité

**Webhooks signés (HMAC-SHA256) :**
```ts
function verifyKpaySignature(payload: string, signature: string, secret: string): boolean {
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}
```

**Idempotence :**
- Un même webhook peut être reçu plusieurs fois (retry K-PAY)
- Vérifier `payment_orders.status` avant traitement : si déjà `succeeded` → ignorer
- `kpay_payment_id` est UNIQUE (index + constraint)

**Rate limiting :**
- `POST /api/payments/initiate` : max 5/min par user (anti-spam)
- `POST /api/payments/webhook/kpay` : pas de rate limit (K-PAY envoie les retries)

**Audit trail :**
- Chaque webhook reçu est stocké (`webhook_payload`, `webhook_received_at`)
- Chaque mutation de statut est tracée dans `metadata` (JSON)

### 8. Instrumentation

- `GET /api/admin/overview` : ajouter `payments: { total_collected, success_rate, by_country, by_provider }`
- Logs structurés : `[payment] initiate order=<id> package=<id> phone=<masked>`
- Logs structurés : `[payment] webhook kpay_id=<id> status=<s> order=<id> credits=<n>`
- Logs structurés : `[payment] failed kpay_id=<id> reason=<r>`

### 9. Seed de configuration

Au premier démarrage, seed idempotent :
- `payment_mode` → `sandbox`
- `kpay_enabled` → `0`
- `kpay_default_provider` → `auto`

## Testing

**Tests de la spec (pattern `verifyConformity.ts`) :**

`backend/scripts/verifyPayment.ts` — fonctions pures, sans clé K-PAY :

1. `resolveProvider('XAF', '+237690000000')` → `orange_cmr`
2. `resolveProvider('KES', '+254700000000')` → `airtel_ke`
3. `resolveProvider('XOF', '+221770000000')` → `orange_sen`
4. `verifyKpaySignature(payload, validSignature, secret)` → `true`
5. `verifyKpaySignature(payload, invalidSignature, secret)` → `false`
6. `verifyKpaySignature('', '', '')` → `false`
7. Double webhook idempotent : 1er `handled=true`, 2e `handled=false`
8. Webhook failed → pas de crédit
9. Webhook succeeded → crédit correct
10. Initiate avec package inactif → error
11. Initiate avec téléphone invalide → error
12. Statut d'une commande inexistante → `null`
13. Statut d'une commande d'un autre user → `null`
14. Mapping devises → providers (6 devises × 2 cas)
15. Transaction atomique : webhook成功 + crédit dans la même transaction

Vérifications globales : `npm --prefix backend run typecheck`, `npm --prefix frontend run lint`, `cd backend && npx tsx scripts/verifyPayment.ts` (cible : 15/15).

## Rollout

1. Migration `db.ts` (table `payment_orders` + settings) — additive, zéro downtime.
2. Backend : `services/payment.ts`, `routes/payments.ts`, intégration `routes/credits.ts` — déployer.
3. Frontend : `PaymentModal`, `PaymentWaiting`, `PaymentResult`, mise à jour `Pricing.tsx` — déployer.
4. Config admin : section K-PAY dans `AdminSettings` — déployer.
5. **Go live** : configurer les clés K-PAY, activer `kpay_enabled=1`, basculer `payment_mode=live`.
6. **Post-deploy** : vérifier un paiement sandbox end-to-end, vérifier les logs, vérifier l'admin.

**Rollback** : `kpay_enabled=0` → le bouton « Acheter » affiche « Paiement temporairement indisponible ». Aucune donnée perdue.

## Future Work

- **Partage WhatsApp** des documents (PDF/PNG) — phase 2.
- **PWA installable** — phase 2.
- **Stripe** comme fallback international — phase 2.
- **Refund via K-PAY** (si l'API le supporte) — phase 3.
- **Paiements récurrents** (abonnements) — phase 3.

## Open Questions

1. **Pays non couvert par K-PAY** : que faire pour les 33 autres pays d'AfroDocs ? → Fallback : mode simulation + message « Paiement non disponible dans votre pays ». K-PAY en ajoute régulièrement.
2. **Numéro de téléphone** : format international (+XXX) ou local ? → K-PAY accepte les deux, mais on stocke en format international pour la portabilité.
3. **Expiration des paiements** : combien de temps un `pending` reste-t-il ouvert ? → 15 minutes (configurable), après quoi le statut passe à `cancelled`.
4. **Frais K-PAY (5%)** : les absorber ou les refacturer ? → Absorber dans le MVP, réévaluer après les premiers revenus.
5. **Webhook en sandbox** : K-PAY envoie-t-il des webhooks en sandbox ? → Oui, le sandbox simule le flow complet.
