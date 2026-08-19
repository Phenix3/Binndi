# SPEC: Sécurité & Confidentialité des données utilisateurs

Statut : PRÊTE POUR IMPLÉMENTATION · Branche cible : `feature/securite-rgpd` · Base : `main`
Contexte : audit de sécurité approfondi (49 contrôles, 13 OK, 6 critiques, 16 moyens, 13 bas)
Dépend de : audit interne (août 2026) · Pas de dépendance fonctionnelle — amélioration transversale

---

## Overview

AfroDocs fonctionne avec un socle fonctionnel solide (auth JWT, bcrypt, Helmet, CORS, validation Zod, harness de rework verrouillé) mais l'audit de sécurité identifie **49 points de contrôle** dont **6 critiques** et **16 moyens** nécessitant des correctifs. Les risques majeurs sont :

1. **Brute-force login** : aucun rate limiting sur `/api/auth/login` — 1000 tentatives/minute possibles.
2. **Vol de session XSS** : JWT stocké dans `localStorage` (vulnérable aux attaques XSS).
3. **Données en clair dans SQLite** : clés API providers, phone numbers, contenus de documents, mots de passe SMTP — tous lisibles en cas de compromission de la DB.
4. **Non-conformité RGPD** : pas de suppression de compte, pas d'export de données (droits fondamentaux).
5. **Double debit crédits** : TOCTOU entre `hasSufficientCredits()` et `debitUser()` sans transaction atomique.
6. **Pas d'audit logging** : les actions admin (blocage, modification user, changement settings) ne sont pas tracées.

Cette spec couvre **3 phases** de correctifs, de la criticité à l'amélioration continue.

## Problem Statement

- **Aujourd'hui** : le code est fonctionnel mais présente des failles qui empêchent une mise en production sécurisée. Un attaquant peut : brute-forcer les mots de passe, voler des sessions via XSS, compromettre des clés API si la DB est exposée, et exploiter des race conditions sur les crédits.
- **Impact** : mise en production impossible sans correctifs. Risque de fuite de données personnelles (noms, emails, téléphones, contenus de documents). Non-conformité RGPD (amendes jusqu'à 4% du CA).
- **Contrainte** : les correctifs ne doivent pas casser le flow existant (backward-compatible, pas de migration destructrice).

## Goals

1. **Phase 1 — Critique** : éliminer les 6 risques critiques (rate limiting, chiffrement clés, RGPD, race condition credits).
2. **Phase 2 — Pré-production** : durcir l'auth (cookies HttpOnly, blacklist JWT), ajouter l'audit logging, timeout IA, rétention données.
3. **Phase 3 — Hardening** : chiffrement DB (SQLCipher), structured logging, pentest externe.
4. **Backward-compatible** : aucun endpoint existant ne change de signature. Les ajouts sont purement additifs.
5. **Testable** : chaque correctif est vérifiable via des scripts de test (pattern `verifyPayment.ts`).

## Non-Goals

- **Refonte complète de l'architecture** : on améliore, on ne réécrit pas.
- **Chiffrement de bout en bout** : trop complexe pour un MVP — on chiffre au repos.
- **Zero-trust complet** : pas de mTLS, pas de VPN — on reste pragmatic.
- **Audit externe (pentest)** : défié à la Phase 3, après les correctifs internes.

## User Stories

- **En tant qu'utilisateur**, je veux que mon mot de passe soit protégé contre le brute-force.
- **En tant qu'utilisateur**, je veux pouvoir supprimer mon compte et toutes mes données (RGPD).
- **En tant qu'utilisateur**, je veux pouvoir exporter mes données personnelles (RGPD).
- **En tant qu'admin**, je veux que les actions critiques soient tracées (audit logging).
- **En tant qu'admin**, je veux que les clés API soient chiffrées en base (pas en clair).
- **En tant que développeur**, je veux que les tests de sécurité soient automatisés.

---

## Phase 1 — Correctifs Critiques (avant MVP public)

### 1.1 Rate limiting global

**Problème** : `POST /api/auth/login` et `POST /api/auth/register` n'ont aucune limite. Un attaquant peut envoyer des milliers de requêtes par minute.

**Solution** : `express-rate-limit` sur toutes les routes, avec des limites différenciées.

```ts
// backend/src/middleware/rateLimit.ts (NOUVEAU)
import rateLimit from 'express-rate-limit';

// Global : 100 requêtes / 15 min par IP
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes. Réessayez dans 15 minutes.' },
});

// Auth : 5 tentatives / 15 min par IP (anti brute-force)
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez dans 15 minutes.' },
});

// Register : 3 comptes / heure par IP (anti spam)
export const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de créations de comptes. Réessayez plus tard.' },
});
```

**Intégration** dans `index.ts` :
```ts
app.use(globalLimiter);                          // toutes les routes
app.use('/api/auth/login', authLimiter);          // override pour login
app.use('/api/auth/register', registerLimiter);   // override pour register
```

**Dépendance** : `npm install express-rate-limit @types/express-rate-limit`.

### 1.2 Chiffrement des clés sensibles en DB

**Problème** : `providers.api_key`, `settings.smtp_pass`, `settings.kpay_password`, `settings.kpay_webhook_secret` sont stockés en clair dans SQLite. Si la DB est exposée (backup, vol de serveur), ces clés sont compromises.

**Solution** : chiffrement applicatif AES-256-GCM avec une clé dérivée d'une variable d'environnement `DATA_ENCRYPTION_KEY`.

```ts
// backend/src/services/crypto.ts (NOUVEAU)
import crypto from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY = Buffer.from(process.env.DATA_ENCRYPTION_KEY || '', 'hex'); // 32 bytes

export function encrypt(plaintext: string): string {
  if (KEY.length !== 32 || !plaintext) return plaintext; // pas de clé → pas de chiffrement (dev)
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:${iv.toString('hex')}:${encrypted.toString('hex')}:${tag.toString('hex')}`;
}

export function decrypt(ciphertext: string): string {
  if (!ciphertext.startsWith('enc:') || KEY.length !== 32) return ciphertext;
  const [, ivHex, encHex, tagHex] = ciphertext.split(':');
  const iv = Buffer.from(ivHex, 'hex');
  const tag = Buffer.from(tagHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGORITHM, KEY, iv);
  decipher.setAuthTag(tag);
  return decipher.update(Buffer.from(encHex, 'hex'), undefined, 'utf8') + decipher.final('utf8');
}

export function isEncrypted(value: string): boolean {
  return value.startsWith('enc:');
}
```

**Chiffrement ciblé** (colonnes sensibles uniquement) :

| Colonne | Table | Action |
|---------|-------|--------|
| `api_key` | `providers` | Chiffrer à l'écriture, déchiffrer à la lecture |
| `smtp_pass` | `settings` | Chiffrer à l'écriture, déchiffrer à la lecture |
| `kpay_password` | `settings` | Chiffrer à l'écriture, déchiffrer à la lecture |
| `kpay_webhook_secret` | `settings` | Chiffrer à l'écriture, déchiffrer à la lecture |

**Migration** : les valeurs existantes (non chiffrées) sont déchiffrées telles quelles (`isEncrypted()` retourne false → pas de déchiffrement). Au prochain `setSetting()` ou update provider, la valeur est chiffrée.

### 1.3 Endpoints RGPD — Suppression de compte

**Problème** : aucun moyen pour un utilisateur de supprimer son compte et ses données (droit à l'oubli, RGPD art. 17).

**Solution** : `DELETE /api/user/account` avec suppression complète et irréversible.

```ts
// routes/user.ts (NOUVEAU ou ajout dans routes/auth.ts)
router.delete('/account', requireAuth, (req, res) => {
  const { userId } = req;
  const user = db.prepare('SELECT id, email, name FROM users WHERE id = ?').get(userId);
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });

  db.transaction(() => {
    // 1. Supprimer les documents (et versions cascade)
    db.prepare('DELETE FROM documents WHERE user_id = ?').run(userId);
    // 2. Supprimer les transactions
    db.prepare('DELETE FROM transactions WHERE user_id = ?').run(userId);
    // 3. Supprimer les paiements
    db.prepare('DELETE FROM payment_orders WHERE user_id = ?').run(userId);
    // 4. Supprimer les notifications
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
    // 5. Supprimer les livraisons
    db.prepare('DELETE FROM deliveries WHERE user_id = ?').run(userId);
    // 6. Supprimer les refus rework
    db.prepare('DELETE FROM rework_refusals WHERE user_id = ?').run(userId);
    // 7. Supprimer le compte
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  })();

  // Logger l'action (audit)
  console.log(`[rgpd] account_deleted user_id=${userId} email=${user.email}`);
  res.json({ ok: true, message: 'Votre compte et toutes vos données ont été supprimés.' });
});
```

**Effets** :
- Documents + versions + livraisons supprimés (cascade ON DELETE CASCADE déjà en place)
- Transactions supprimées
- Payment orders supprimées (pas de donnée financière conservée)
- Le compte est définitivement supprimé (pas de soft delete)

### 1.4 Endpoints RGPD — Export de données

**Problème** : aucun moyen pour un utilisateur d'exporter ses données personnelles (droit à la portabilité, RGPD art. 20).

**Solution** : `GET /api/user/export` retourne un ZIP contenant toutes les données utilisateur en JSON.

```ts
// routes/user.ts
router.get('/export', requireAuth, async (req, res) => {
  const { userId } = req;

  const user = db.prepare('SELECT id, email, name, role, created_at, last_login_at FROM users WHERE id = ?').get(userId);
  const profile = getUserProfile(userId);
  const documents = db.prepare('SELECT * FROM documents WHERE user_id = ?').all(userId);
  const transactions = db.prepare('SELECT * FROM transactions WHERE user_id = ?').all(userId);
  const payments = db.prepare('SELECT id, package_id, amount, currency, status, created_at, paid_at FROM payment_orders WHERE user_id = ?').all(userId);

  const exportData = {
    export_date: new Date().toISOString(),
    user,
    profile,
    documents,
    transactions,
    payments,
  };

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="afrodocs-export-${userId}-${Date.now()}.json"`);
  res.json(exportData);
});
```

### 1.5 Atomicité du débit de crédits

**Problème** : `hasSufficientCredits()` et `debitUser()` ne sont pas dans la même transaction. Race condition possible entre le check et le debit.

**Solution** : fusionner le check et le debit dans une seule transaction atomique.

```ts
// services/credits.ts — modifier debitUser()
export function debitUserAtomic(userId: number, amount: number, description: string): boolean {
  let success = false;
  db.transaction(() => {
    const balance = (db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number }).credits;
    if (balance < amount) return; // rollback automatique
    db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?').run(amount, userId);
    db.prepare("INSERT INTO transactions (user_id, amount, type, description) VALUES (?,?, 'charge', ?)").run(userId, -amount, description);
    success = true;
  })();
  return success;
}
```

**Routes concernées** : `routes/documents.ts` (generate + rework) et `routes/credits.ts` (purchase).

---

## Phase 2 — Durcissement Pré-Production

### 2.1 Migration JWT → cookie HttpOnly

**Problème** : le JWT dans `localStorage` est volable par XSS.

**Solution** : migrer vers un cookie `HttpOnly` + `Secure` + `SameSite=Strict`.

```ts
// Frontend : api.ts — suppression du token du localStorage
// Au login/register, le backend set un cookie :
res.cookie('afrodocs_token', token, {
  httpOnly: true,
  secure: true,           // HTTPS uniquement
  sameSite: 'strict',
  maxAge: 7 * 24 * 3600 * 1000, // 7 jours
});

// Backend : middleware/auth.ts — lire le cookie
function extractToken(req: Request): string | null {
  // Cookie d'abord
  const cookieToken = req.cookies?.afrodocs_token;
  if (cookieToken) return cookieToken;
  // Fallback Authorization header (pour API mobile)
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return null;
}
```

**Migration** : pendant 30 jours, supporter les deux (cookie + header) pour ne pas casser les sessions existantes.

### 2.2 Audit logging structuré

**Problème** : les actions admin critiques (blocage, modification user, changement settings) ne sont pas tracées.

**Solution** : table `audit_logs` + middleware.

```sql
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,           -- admin qui a fait l'action (NULL = système)
  action TEXT NOT NULL,      -- 'user.block', 'user.password_change', 'settings.update', etc.
  target_type TEXT,          -- 'user', 'document', 'settings', etc.
  target_id INTEGER,
  details TEXT DEFAULT '{}', -- JSON: ce qui a changé
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

**Actions tracées** :
- `user.block` / `user.unblock`
- `user.password_change` (admin change le mdp d'un user)
- `user.role_change`
- `user.credits_adjust`
- `settings.update` (avec l'ancienne et la nouvelle valeur)
- `payment.initiate` / `payment.webhook`
- `document.generate` / `document.delete`

### 2.3 Timeout sur les appels IA

**Problème** : les appels OpenAI/Anthropic n'ont pas de timeout — un provider lent bloque un thread indefiniment.

**Solution** : `AbortController` avec timeout de 60 secondes.

```ts
// services/ai.ts
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 60_000);
try {
  const completion = await client.chat.completions.create({ ... }, { signal: controller.signal });
} finally {
  clearTimeout(timeout);
}
```

### 2.4 Politique de rétention des données

**Problème** : les webhooks K-PAY, les logs console, les emails ne sont jamais purgés.

**Solution** : sweep périodique de rétention.

| Donnée | Rétention | Action |
|--------|-----------|--------|
| `webhook_payload` (payment_orders) | 90 jours | Mettre à NULL |
| `audit_logs` | 1 an | Supprimer les lignes > 1 an |
| Logs console | 30 jours | Structured logging + rotation |
| `payment_orders` échoués | 30 jours | Supprimer (garder les succès) |
| Documents archivés | Pas de rétention | Conservés (données utilisateur) |

### 2.5 Documentation DPA (Data Processing Agreement)

**Problème** : les données utilisateur sont envoyées à OpenAI/Anthropic sans DPA documenté.

**Solution** : créer un document `docs/DPA-afrodocs.md` qui liste :
- Les données envoyées (noms, adresses, contenus de documents)
- Les finalités (génération de documents administratifs)
- Les mesures de sécurité (chiffrement en transit, pas de stockage côté provider)
- Les droits des utilisateurs (suppression, export)
- Les sous-traitants (OpenAI, Anthropic, K-PAY)

---

## Phase 3 — Hardening

### 3.1 Chiffrement DB (SQLCipher)

**Problème** : SQLite non chiffré — si la DB est exposée, toutes les données sont lisibles.

**Solution** : migrer vers `better-sqlite3` avec le support SQLCipher, ou chiffrer les colonnes sensibles au niveau applicatif (déjà couvert en Phase 1 pour les clés API).

**Alternative** : si SQLCipher est trop complexe, chiffrer le disque au niveau OS (LUKS, BitLocker, EBS volume encryption).

### 3.2 Structured logging

**Problème** : les logs sont en `console.log` — pas de niveaux, pas de format JSON, pas de shipping.

**Solution** : migrer vers un logger structuré (ex: `pino`) avec levels (info, warn, error), format JSON, et shipping vers un service d'observabilité (ex: Grafana, Sentry).

### 3.3 Pentest externe

**Solution** : après les correctifs Phase 1 et 2, engager un pentest externe pour valider les améliorations.

---

## Data Model (additions)

### Table `audit_logs` (Phase 2)

```sql
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id INTEGER,
  details TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
```

### Nouvelle dépendance npm

```json
{
  "express-rate-limit": "^7.4.0",
  "@types/express-rate-limit": "^6.0.0"
}
```

---

## Routes (additions)

| Méthode | Route | Phase | Auth | Description |
|---------|-------|-------|------|-------------|
| `DELETE` | `/api/user/account` | P1 | `requireAuth` | Suppression complète du compte + données |
| `GET` | `/api/user/export` | P1 | `requireAuth` | Export JSON de toutes les données |

Les routes existantes ne changent PAS de signature.

---

## Sécurité détaillée

### 1. Brute-force protection

| Route | Limite | Fenêtre | Action |
|-------|--------|---------|--------|
| `POST /api/auth/login` | 5 req | 15 min / IP | 429 + message |
| `POST /api/auth/register` | 3 req | 60 min / IP | 429 + message |
| `POST /api/payments/initiate` | 5 req | 1 min / user | 429 + message |
| Toutes les autres | 100 req | 15 min / IP | 429 + message |

### 2. Chiffrement

| Donnée | Méthode | Clé | Algorithme |
|--------|---------|-----|------------|
| `providers.api_key` | Applicatif | `DATA_ENCRYPTION_KEY` (env) | AES-256-GCM |
| `settings.smtp_pass` | Applicatif | `DATA_ENCRYPTION_KEY` (env) | AES-256-GCM |
| `settings.kpay_password` | Applicatif | `DATA_ENCRYPTION_KEY` (env) | AES-256-GCM |
| `settings.kpay_webhook_secret` | Applicatif | `DATA_ENCRYPTION_KEY` (env) | AES-256-GCM |
| Transit | TLS (reverse proxy) | — | TLS 1.2+ |

### 3. RGPD

| Droit | Article | Endpoint | Implémentation |
|-------|---------|----------|----------------|
| Droit à l'oubli | Art. 17 | `DELETE /api/user/account` | Suppression complète en transaction |
| Droit à la portabilité | Art. 20 | `GET /api/user/export` | Export JSON structuré |
| Droit d'accès | Art. 15 | `GET /api/auth/me` | Déjà implémenté |

### 4. Audit logging

| Action | Cible | Détails loggués |
|--------|-------|-----------------|
| `user.block` | user | raison, date |
| `user.password_change` | user | — |
| `user.role_change` | user | ancien → nouveau rôle |
| `user.credits_adjust` | user | montant, opération |
| `settings.update` | settings | clé, ancienne → nouvelle valeur |
| `payment.initiate` | payment_order | package, montant, provider |
| `payment.webhook` | payment_order | statut, kpay_id |

---

## Testing

**Script de vérification** : `backend/scripts/verifySecurity.ts` (NOUVEAU)

Cas de test :
1. Rate limiting login : 6ème tentative → 429
2. Rate limiting register : 4ème tentative → 429
3. Rate limiting global : 101ème requête → 429
4. Suppression de compte : documents supprimés, transactions supprimées, compte supprimé
5. Export de données : JSON contient user, profile, documents, transactions
6. Atomicité débit : concurrent debit avec solde insuffisant → 1 réussi, 1 échoué
7. Chiffrement : `encrypt(plaintext)` → commence par `enc:`, `decrypt(enc)` → plaintext
8. Chiffrement : `decrypt(plaintext non chiffré)` → plaintext inchangé (backward-compat)
9. Audit log : action admin → ligne créée dans `audit_logs`
10. Cookie HttpOnly : login → cookie défini, `document.cookie` ne le voit pas

**Vérification** :
```bash
cd backend && npm run typecheck
cd frontend && npm run lint
cd backend && npx tsx scripts/verifySecurity.ts
```

---

## Rollout

### Phase 1 (immédiat, 2-3 jours)

1. Branche `feature/securite-rgpd` depuis `main`
2. `npm install express-rate-limit` + types
3. Créer `middleware/rateLimit.ts` + `services/crypto.ts`
4. Modifier `index.ts` (rate limiting global)
5. Modifier `routes/auth.ts` (rate limiting login/register)
6. Modifier `services/credits.ts` (atomicité debit)
7. Ajouter `routes/user.ts` (DELETE /account, GET /export)
8. Modifier `services/settings.ts` + `routes/admin.ts` (chiffrement clés)
9. Script `verifySecurity.ts`
10. Typecheck + tests

### Phase 2 (pré-production, 1 semaine)

1. Migration JWT → cookie HttpOnly (+ backward-compat 30j)
2. Table `audit_logs` + logging middleware
3. Timeout appels IA (AbortController)
4. Sweep rétention données
5. Documentation DPA

### Phase 3 (hardening, 2 semaines)

1. SQLCipher ou chiffrement disque
2. Structured logging (pino)
3. Pentest externe

**Rollback Phase 1** : les rate limiters sont additifs (suppression de la ligne dans `index.ts`). Les endpoints RGPD sont additifs (suppression du fichier `routes/user.ts`). Le chiffrement est transparent (les valeurs non chiffrées passent telles quelles).

---

## Risques

| Risque | Impact | Mitigation |
|--------|--------|------------|
| Rate limiting bloque des utilisateurs légitimes | Moyen | Limites generosas (100/15min), messages clairs |
| Chiffrement casse les providers existants | Élevé | `isEncrypted()` détecte les anciennes valeurs, pas de déchiffrement nécessaire |
| Suppression de compte casse les documents d'autres users | Faible | Les documents sont supprimés avec CASCADE |
| Migration JWT → cookie casse les sessions | Élevé | Backward-compat 30j (cookie + header) |
| Audit logging impacte les performances | Faible | Écriture async, pas synchrone |

---

## Future Work

- **Chiffrement de bout en bout** des documents (Phase 4)
- **Pentest externe** régulier (annuel)
- **Bug bounty** program (Phase 4)
- **SOC 2** compliance (Phase 4)
- **ISO 27001** (Phase 5)
