# ROADMAP — AfroDocs

Généré lors de la revue CEO (`/plan-ceo-review`, août 2026). Ce document est la base de planification de la suite : il capture l'état actuel, le paysage, le challenge de prémisse, le dream state et les trois approches stratégiques proposées. La direction n'est **pas encore tranchée** — les approches A, B et C sont présentées avec leur recommandation, en attente de décision.

---

## 1. État actuel (audit)

**Produit** : générateur de documents administratifs piloté par IA pour l'Afrique (45 pays, 5 régions). Backend Express + TypeScript + SQLite (better-sqlite3), frontend React + Vite + Tailwind, i18n fr/en.

**Ce qui est solide :**
- Chaîne d'agents configurable (rédacteur → adaptateur régional → correcteur), fournisseurs OpenAI-compatible + Anthropic.
- Types de documents dynamiques (champs, prompts, agents, coût en crédits) administrables sans code.
- Harness de modification **verrouillé** (`services/rework.ts`) : prompt système constant, enveloppe JSON stricte, refus hors périmètre (400 + remboursement), journal d'audit (`rework_refusals`).
- Chaîne de sanctions complète et tracée : comptabilisation des refus par utilisateur, seuil de blocage automatique configurable, délai de grâce avec expiration, statut intermédiaire « Averti », blocage/réactivation manuels avec motif personnalisable, e-mails à chaque étape (avertissement, blocage, réactivation), notifications admin in-app + e-mail.
- Service mailer SMTP (nodemailer) avec repli console, exports Markdown/HTML/DOCX/PDF, mise en page configurable (`template_config`) et gabarits print-ready.

**Ce qui manque / faiblesses :**
- **La monétisation est simulée** : `POST /api/credits/purchase` est une simulation — aucun paiement réel (ni mobile money, ni Stripe).
- **Aucune suite de tests** (seulement typechecks + `verifyReworkHarness.ts`) — risque majeur pour un produit avec flux d'argent et sanctions.
- E-mails en console (`[mail:dev]`) tant que le SMTP n'est pas configuré ; seuil de blocage automatique désactivé par défaut.
- ~10 types de documents préchargés, pas de distribution ni d'acquisition.
- README : « Projet de démonstration — usage interne ».

**Constats stratégiques :**
- Le travail récent est presque entièrement de la **gouvernance** (harness, audit, sanctions, notifications) — zéro travail orienté revenus ou acquisition.
- Cette gouvernance est **exactement ce qu'un acheteur B2B exige** (école, agence de recrutement, ministère) : contrôle, conformité, traçabilité.
- Les garde-fous d'un produit d'entreprise sont construits sans encore décider qui va payer.

---

## 2. Paysage concurrentiel (3 couches)

- **Couche 1 (éprouvé)** : générateurs de lettres par gabarits statiques (ex. LettrePro Afrique). Coût marginal nul, mais zéro intelligence : pas d'adaptation au pays, pas de révision, pas de modification itérative.
- **Couche 2 (tendance)** : le marché legal-tech / IA documentaire explose (CAGR 9–28 %, ~73 Md$ d'ici 2035), y compris en Afrique francophone. Les gagnants vont au-delà du texte : validation, conformité, workflows.
- **Couche 3 (premier principe)** : le vrai travail à faire n'est pas « écrire une lettre » — c'est **obtenir un document que l'administration acceptera**. L'utilisateur revient parce que son attestation a été acceptée du premier coup, pas parce que la lettre est jolie. Besoin cyclique lié aux événements de vie (emploi, bourse, logement, attestations, réclamations). Paiement en Afrique = **mobile money**, pas carte.

---

## 3. Challenge de prémisse

La métrique actuelle (générations faites) est un **proxy trompeur**. Si le taux d'acceptation des documents est bas, chaque génération détruit de la confiance.

> **KPI cible : documents acceptés / documents générés.**

Tout le reste (crédits, packs, agents) est de l'infrastructure au service de cette seule promesse. La question à trancher avant tout investissement : **qui paie, et pour quelle promesse ?**

---

## 4. Dream state (12 mois)

```
  AUJOURD'HUI                     PROCHAINE ÉTAPE                CIBLE 12 MOIS
  Démo avec paiement simulé  -->  Un canal de revenus réel  -->  « Canva des documents
  Lettres isolées, 10 types        + un moat (acceptation)       administratifs d'Afrique »
  Paiement par carte (inexistant)  + un canal d'acquisition       Documents acceptés +
  Aucune distribution              (mobile money, WhatsApp)      dossiers complets + API B2B
```

---

## 5. Trois approches stratégiques

### APPROCHE A — « Boucler la boucle de revenus » (consumer)

Boucler le cycle monétaire : paiements réels **mobile money** (Orange Money, MTN MoMo, Wave) + Stripe en secours, **partage WhatsApp** des documents (PDF/PNG), **PWA installable**. Remplace la simulation d'achat.

- **Effort** : L (humain ~3–4 sem. / CC ~1–2 j.) · **Risque** : moyen (intégrations paiement, conformité) · **Completeness** : 6/10
- ✅ Réutilise crédits/transactions, exports PDF/DOCX, pages Pricing/Pack
- ❌ Ne crée aucun moat : les lettres IA deviennent un produit de commodité
- ❌ Dépend de contrats avec des agrégateurs mobile money
- **Réutilise** : `services/credits.ts`, `routes/credits.ts`, `pages/Pricing.tsx`, exports

### APPROCHE B — « L'intelligence documentaire » (le moat)

La couche d'acceptation : base de **formats institutionnels par pays** (gabarits validés localement), **validation de conformité** avant livraison, **cycle de vie du document** (versions, renouvellement d'attestation, dossier complet CV + lettres + justificatifs).

- **Effort** : XL (humain ~2 mois / CC ~1 sem.) · **Risque** : moyen (qualité des données institutionnelles) · **Completeness** : 10/10
- ✅ Seule vraie différenciation durable (la rédaction IA est un commodity)
- ✅ Capitalise sur le harness verrouillé et `template_config`
- ❌ Lent à livrer, demande une source de vérité administrative
- **Réutilise** : harness `rework.ts`, `templateConfig.ts`, `services/sections.ts`

### APPROCHE C — « Plateforme B2B / white-label » (monétiser ce qui est construit)

**API de génération** + **portail multi-tenant** pour écoles, agences de recrutement, plateformes RH. La gouvernance (harness verrouillé, audit des refus, sanctions, notifications) devient l'argument de vente : conformité et contrôle pour les institutions.

- **Effort** : M-L (humain ~3–4 sem. / CC ~1 sem.) · **Risque** : faible-moyen (vente B2B lente) · **Completeness** : 8/10
- ✅ Monétise directement l'infrastructure de gouvernance déjà livrée
- ✅ Revenu récurrent par contrat, pas par micro-paiement
- ❌ Nécessite une offre API / multi-tenant qui n'existe pas encore
- ❌ Cycle de vente plus long
- **Réutilise** : toute la couche admin/audit/gouvernance + `services/generator.ts` comme moteur

---

## 6. Recommandation

**C** — le chemin le plus court vers un revenu réel, et il monétise précisément ce qui vient d'être construit (la gouvernance est un argument de vente B2B, pas une feature consommateur).

- **A** (mobile money) reste le prérequis de toute monétisation et peut être ajouté comme couche.
- **B** est le moat à construire en phase 2, quelle que soit la voie choisie.

---

## 7. Décisions en attente

- [ ] **Choisir l'approche** (A / B / C) — la revue complète (architecture, erreurs, sécurité, tests, déploiement) se fera sur la direction choisie.
- [ ] Trancher le **KPI cible** (taux d'acceptation des documents) et les métriques associées.
- [ ] Prioriser la **dette technique** (absence de suite de tests) avant ou pendant la mise en œuvre.

## 8. Avancement (approche B — conformité documentaire)

- **Spec** : `docs/superpower/specs/SPEC-approche-b-conformite-documentaire.md` (B1+B2).
- **Plan** : `docs/superpower/plans/PLAN-approche-b-conformite-documentaire.md` (milestones M0→M6, 16 tests, décisions D1-D8).
- **Statut B1+B2 : IMPLÉMENTÉ ET FUSIONNÉ** sur main (`fc1ca77`) — table `doc_format_variants`, service `services/conformity.ts` (validateur pur + auto-correction verrouillée + fail-open), intégration génération/rework, CRUD admin + overview, badge/checklist `DocumentView`, page admin « Formats institutionnels », seed de démonstration, suite de tests `verifyConformity.ts` (40/40).
- **Statut B3 (cycle de vie) : IMPLÉMENTÉ ET FUSIONNÉ** sur main (`3ee8aa2`) — statuts étendus (`delivered`/`renewed`/`archived` terminal), transitions verrouillées (`services/lifecycle.ts`), versionnage automatique + restauration, délivrance avec expiration (90 j par défaut), renouvellement, badges d'expiration, suite de tests `verifyLifecycle.ts` (35/35).
- **Statut B4 (boucle d'acceptation) : IMPLÉMENTÉ** (spec/plan `docs/superpower/specs|plans/approche-b4-boucle-acceptation.md`, branche `feature/boucle-acceptation`) — table `deliveries` (une ligne par remise : délivrance **et** renouvellement), verdict post-livraison (motifs fermés `structure|mentions|destinataire|registre|pieces|autre`, réversible tant que non archivé), taux d'acceptation = acceptés / verdicts renseignés (`services/acceptance.ts`), endpoints `POST /api/documents/:id/feedback` et `GET /api/admin/deliveries`, carte sondage `DocumentView`, page admin « Acceptation des documents », `acceptance` dans l'overview, suite de tests `verifyAcceptance.ts` (42/42).
- **Statut B4 phase 3 (enrichissement des variants) : IMPLÉMENTÉ** (spec/plan `docs/superpower/specs|plans/approche-b4-enrichissement-variants.md`) — les détails libres des rejets sont agrégés par variant (et par contexte sans variant, signal de couverture) et transformés en **suggestions de spec** (extraction pure n-grammes + stopwords + fréquence, `services/enrichment.ts`) ; l'application passe par `POST /api/admin/enrichment/apply` (garde-fous 404/400/409, dédup normalisée) et **chaque écriture est validée par un admin et tracée** dans `variant_suggestions` (audit). UI : page admin « Enrichissement des formats ». Suite de tests `verifyEnrichment.ts` (43/43).
- **Statut B4 phase 3 (relance du sondage) : IMPLÉMENTÉ** (spec/plan `docs/superpower/specs|plans/approche-b4-relance-sondage.md`) — balayage périodique (démarrage + 30 min, pattern `sweepGraceExpirations`) qui envoie **un** e-mail unique aux remises sans verdict plus anciennes que `acceptance_reminder_days` jours (réglage admin, défaut 7, 0 = désactivé) : éligibilité verrouillée (`pendingAcceptanceReminders` : statut `delivered`/`renewed`, sans verdict, jamais relancée), marqueur `deliveries.reminded_at` posé uniquement après envoi réussi (un échec SMTP reste éligible), builder pur `buildAcceptanceReminderMail` (testé via `sender` injectable). UI : réglage dans AdminSettings. Suite de tests `verifyReminder.ts` (28/28).
- **Phase 2 restante** : B3/R5 (dossiers/bundles, composition de dossiers) reste déferré. Phase 3 restante : taux d'acceptation public (Landing/Pricing).
- **Mise en production (MVP) : PLAN RÉDIGÉ — M0 (CI) et M1 (secrets/dotenv/validation) IMPLÉMENTÉS** — M0 : `.github/workflows/ci.yml` (typechecks, 9 suites `verify*` sur base SQLite jetable + seed, builds backend/frontend) ; correction au passage de `verifyPayment.ts`, silencieusement cassé depuis le durcissement C3 (signature webhook obligatoire non signée dans les cas 14-15, secret absent des fixtures sur base neuve). (`docs/superpower/plans/PLAN-mise-en-production.md`) — décision : SQLite conservé pour le lancement (VPS/PaaS à disque), migration Postgres déclenchée par l'approche C ; milestones M0→M6 (git/CI, secrets + `.env.example` + `dotenv` + validation au boot, service manager + TLS, frontend même origine Nginx/Caddy, SMTP réel + flux B4, backups SQLite + monitoring, rate limiting + checklist post-deploy), scénario 2 documenté (serverless → Postgres, coût du refactor async), hors périmètre : paiement réel (approche A).

## 9. Avancement (approche A — paiement réel K-PAY)

- **Spec** : `docs/superpower/specs/SPEC-approche-a-paiement-kpay.md`.
- **Plan** : `docs/superpower/plans/PLAN-approche-a-paiement-kpay.md` (milestones M0→M6, 32 tests, décisions D1-D8).
- **Statut : IMPLÉMENTÉ** (branche `feature/approche-a-kpay`) :
  - **M1** : Table `payment_orders` + settings K-PAY (`db.ts`, `seed.ts`), service `services/payment.ts` (initiatePayment, handleKpayWebhook, getPaymentStatus, verifyKpaySignature, resolveProvider, maskPhone, expirePendingPayments, listPaymentOrders, getPaymentStats).
  - **M2** : Tests `scripts/verifyPayment.ts` (32/32) — resolveProvider (6 cas), verifySignature (3 cas), maskPhone (3 cas), getPaymentMethod (3 cas), getPaymentStatus (2 cas), handleKpayWebhook succeeded (7 assertions), handleKpayWebhook failed (3 assertions), generateRefId (2 cas).
  - **M3** : Routes `routes/payments.ts` (initiate, status, webhook, check, list, admin stats), intégration `routes/credits.ts` (mode dual sandbox/live), sweep `expirePendingPayments` dans `index.ts` (5 min).
  - **M4** : Frontend `components/payment/PaymentModal.tsx` (sélection provider, saisie téléphone, détection pays), `PaymentWaiting.tsx` (polling 3s, timeout 5 min), intégration `Pricing.tsx`.
  - **M5** : Settings admin K-PAY dans `AdminSettings.tsx` (toggle enabled, mode sandbox/live, clés API masquées, provider par défaut, lien doc).
  - **M6** : Documentation `AGENT.md` (section Paiement K-PAY), `ROADMAP.md` (cette section).
- **Provider** : K-PAY (`https://pay.esicia.com/`) — Base URL, auth Basic + Kpay-Key, webhooks signés.
- **Couverture** : 12 pays (Bénin, Cameroun, Côte d'Ivoire, Congo, Congo-Brazzaville, Gabon, Kenya, Rwanda, Sénégal, Sierra Leone, Ouganda, Zambie), 23 opérateurs.
- **Prochaine étape** : configurer les clés K-PAY en sandbox, tester end-to-end, puis go live.

## 11. Avancement (approche C — plateforme B2B / API)

- **Spec** : `docs/superpower/specs/SPEC-approche-c-plateforme-b2b.md`
- **Plan** : `docs/superpower/plans/PLAN-approche-c-plateforme-b2b.md`
- **Statut Phase 1 (multi-tenant) : IMPLÉMENTÉ** — tables `tenants`, `tenant_users`, `api_keys`, `usage_counters`, `webhook_deliveries` + colonne `tenant_id` sur 17 tables métier + index. Suite `verifyTenant.ts` (21/21).
- **Statut Phase 2 (auth API par clé) : IMPLÉMENTÉ** — `tenant/apiKey.ts` (génération `ak_live_`, hash bcrypt, vérification, rotation) + `middleware/apiAuth.ts` (Bearer → tenantId). Suite `verifyApiAuth.ts` (9/9).
- **Statut Phase 3 (routes B2B) : IMPLÉMENTÉ** — routes `/api/v1` (documents, formats, usage, keys) + montage dans `index.ts`. Suite `verifyApi.ts` (12/12).
- **Statut Phase 4 (quotas & facturation) : IMPLÉMENTÉ** — `services/billing.ts` (consommation quotas documents/reworks/credits, reset mensuel cron), routes `/api/v1/billing/*` (check, usage, checkout Stripe simulé, webhook Stripe). Suite `verifyBilling.ts` (12/12).
- **Statut Phase 5 (webhooks sortants) : IMPLÉMENTÉ** — `services/webhooks.ts` (dispatch HMAC-SHA256 + retry exponentiel 5 tentatives), routes `/api/v1/webhooks/*` (config, emit, deliveries, replay). Suite `verifyWebhooks.ts` (10/10).
- **Statut Phase 6 (portail tenant frontend) : IMPLÉMENTÉ** — `frontend/src/pages/tenant/*` (dashboard, documents, formats, api-keys, usage, settings), `lib/apiTenant.ts` (client API clé Bearer), `lib/tenantStore.tsx` (auth contexte React), routes `/tenant/*`. Typecheck frontend OK.
- **Prochaine phase** : Phase 7 (migration Postgres).

## 10. Sécurité & Confidentialité (transversal)

- **Spec** : `docs/superpower/specs/SPEC-securite-confidentialite.md` (49 contrôles, 6 critiques).
- **Plan** : `docs/superpower/plans/PLAN-securite-confidentialite.md` (3 phases, milestones M0→M6, 11 tests).
- **Statut Phase 1 : IMPLÉMENTÉ** (branche `feature/securite-rgpd`) :
- **Phase 1 — Critiques** (avant MVP public, 2-3 jours) :
  - **M1** : Rate limiting global (`middleware/rateLimit.ts`, `express-rate-limit`) — global 100/15min/IP, login 5/15min/IP, register 3/60min/IP. Intégré dans `index.ts`.
  - **M2** : Chiffrement des clés sensibles en DB (`services/crypto.ts`, AES-256-GCM lazy key) — `providers.api_key`, `settings.smtp_pass`, `settings.kpay_password`, `settings.kpay_webhook_secret`. Transparent (valeur non chiffrée = pas de déchiffrement). Intégré dans `services/settings.ts` et `routes/admin.ts`.
  - **M3** : Endpoints RGPD (`routes/user.ts`) — `DELETE /api/user/account` (suppression complète en transaction, cascade) + `GET /api/user/export` (JSON structuré : user, profile, documents, transactions, payments).
  - **M4** : Atomicité débit crédits — `debitUserAtomic()` dans `services/credits.ts` fusionne check + debit dans une seule transaction SQLite. Utilisé par `routes/documents.ts` (generate + rework).
  - **M5** : Script `verifySecurity.ts` (20/20) — crypto (5 cas), debit atomic (4 assertions), chiffrement settings (4 assertions), RGPD export (3 assertions), RGPD suppression (4 assertions).
  - **M6** : Documentation AGENT.md + ROADMAP.md.
- **Phase 2 — Pré-production : IMPLÉMENTÉE** :
  - **M1** : JWT → cookie HttpOnly (`middleware/auth.ts` : `extractToken()` lit cookie `afrodocs_token` puis fallback Bearer ; `routes/auth.ts` : `setTokenCookie()` httpOnly/secure/sameSite/7j ; nouveau `POST /api/auth/logout` pour clear cookie). Supporté par `cookie-parser` dans `index.ts`.
  - **M2** : Audit logging structuré (`services/audit.ts` : `logAudit()` fail-open, `extractIp()` X-Forwarded-For). Table `audit_logs` dans `db.ts`. Journalisation dans `routes/users.ts` (block/unblock/role_change/password_change/credits_adjust), `routes/admin.ts` (settings.update), `routes/documents.ts` (document.generate/document.delete).
  - **M3** : Timeout appels IA 60s (`services/ai.ts` : AbortController sur Anthropic + OpenAI, erreur descriptive, nettoyage en `finally`).
  - **M4** : Rétention données (`services/retention.ts` : `runRetentionSweep()` — webhook_payloads > 90j NULL, audit_logs > 1 an DELETE, paiements échoués > 30j DELETE). Balayage au démarrage + toutes les 6h dans `index.ts`.
  - **M5** : Frontend adapté (`api.ts` : `credentials: 'include'`, `store.tsx` : restauration session cookie au mount + logout appelle `POST /api/auth/logout`).
  - **M6** : Documentation AGENT.md + ROADMAP.md.
- **Phase 3 — Hardening : IMPLÉMENTÉE** :
  - **M1** : Structured logging pino (`services/logger.ts` : logger JSON en prod, pino-pretty en dev, niveaux configurable via `LOG_LEVEL`, `createChildLogger()` pour les modules). Tous les `console.log/error/warn` du backend remplacés (index.ts, services/*, routes/*).
  - **M2** : Disk encryption documentation — le chiffrement applicatif (AES-256-GCM, Phase 1) couvre les clés sensibles ; le chiffrement disque (LUKS/BitLocker/EBS) est documenté comme prérequis déploiement.
  - **M3** : Pentest hardening checklist (`docs/PENTEST-checklist.md` : 45 contrôles ✅, 10 ⚠️ de déploiement — auth, injections, chiffrement, audit, API, RGPD, dépendances, déploiement).
  - **M4** : Documentation AGENT.md + ROADMAP.md.
- **Décisions clés** : chiffrement applicatif AES-256-GCM (pas KMS externe), hard delete RGPD (pas soft delete), backward-compatible (pas de migration destructrice).
- **Tests** : `verifySecurity.ts` — crypto, debitAtomic, chiffrement, RGPD, audit logging (11 cas, sans IA). Phase 2 vérifiée par typecheck backend + frontend. Phase 3 vérifiée par typecheck backend (pino structured logging) + pentest checklist (`docs/PENTEST-checklist.md`).
