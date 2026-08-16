# PLAN: Boucle d'acceptation réelle — livraisons et sondage post-livraison (B4)

Statut : PRÊT POUR EXÉCUTION · Branche cible : `feature/boucle-acceptation` · Base : `main` (3ee8aa2)
Spec de référence : `docs/superpower/specs/SPEC-approche-b4-boucle-acceptation.md`
Mode de revue : **SELECTIVE EXPANSION** — scope de la spec conservé + durcissements de la revue CEO.

---

## Décisions de revue (prises dans ce plan, réversibles)

| # | Décision | Choix | Alternative |
|---|---|---|---|
| D1 | Cycle de remise | **Une remise par période de validité** : délivrance + chaque renouvellement créent une ligne `deliveries` | Une seule remise par document |
| D2 | Verdict réversible | **Oui, tant que non archivé** : un nouveau verdict remplace le précédent sur la même remise (correction d'erreur de clic) | Verdict verrouillé (audit strict) |
| D3 | Motifs de rejet | Catégories **fermées** dans le code : `structure, mentions, destinataire, registre, pieces, autre` | Texte libre uniquement |
| D4 | Détail libre | `details` optionnel (≤ 500 car.), affiché brut dans l'admin | Pas de détail libre |
| D5 | **Tie-break remise (Finding 1)** | `latestDelivery` = id maximal (déterministe) — jamais d'ambiguïté entre deux remises du même document | Ordre temporel implicite |
| D6 | **Invariant comptage (Finding 2)** | `acceptance_rate` = acceptés / **verdicts renseignés** (jamais / total remises) — documenté dans l'UI | Acceptés / total remises (chiffre trompeur) |
| D7 | **Idempotence feedback (Finding 3)** | Un feedback ne crée **jamais** de remise : échec si aucune remise (409), réussite = UPDATE de la dernière | Auto-création silencieuse (fausse donnée) |
| D8 | **Fail-open sondage (Finding 4)** | Le sondage n'interfère jamais avec le cycle de vie : échec du feedback = erreur visible, aucun changement de statut, aucune pénalité | Échec silencieux |

---

## Milestones

### M0 — Branche + conventions (10 min)

- Créer `feature/boucle-acceptation` depuis `main` (3ee8aa2).
- Conventions : imports backend avec extension `.js` (NodeNext), Zod pour les entrées, réponses `{ error }` en français, requêtes préparées better-sqlite3, locales fr/en + trDb pour les libellés DB.

### M1 — Fondations données + service (backend)

Fichiers : `backend/src/db.ts`, `backend/src/types.ts`, `backend/src/services/acceptance.ts` (NOUVEAU)

1. **`db.ts`** : table `deliveries` (DDL spec §1) + index `document` / `user` / `variant`.
2. **`types.ts`** (backend) : `RejectionReason` (union des 6 catégories), `Delivery { id, document_id, user_id, format_variant_id, accepted: boolean \| null, rejection_reason, details, feedback_at, created_at }`, `DeliveryFeedbackInput`, `AcceptanceStats { total, answered, accepted, rejected, acceptance_rate, by_type, by_country, by_variant, rejection_reasons }`.
3. **`acceptance.ts`** — fonctions pures et requêtes verrouillées :
   - `REJECTION_REASONS` (const) + `isRejectionReason(v)` ;
   - `createDelivery(docId)` : INSERT avec le `format_variant_id` courant du document (B1+B2) ; une ligne par remise (D1) ;
   - `latestDelivery(docId)` : `ORDER BY id DESC LIMIT 1` (D5) ;
   - `recordFeedback(docId, userId, input)` : garde-fous (appartenance, statut `delivered`/`renewed`, remise existante D7) ; `accepted=true` → NULL ; `accepted=false` → motif requis (D3) ; UPDATE de la dernière remise (D2) ; `details` tronqué (D4) ;
   - `acceptanceStats()` : comptes + taux (D6) + groupements `by_type` / `by_country` / `by_variant` / `rejection_reasons` ;
   - `rejectionReasonLabel(reason)` → clé trDb `rej:`.

Vérification : `npm --prefix backend run typecheck`.

### M2 — Tests du service (ÉCRITS EN PREMIER, TDD)

Fichier : `backend/scripts/verifyAcceptance.ts` (NOUVEAU) — pattern `verifyLifecycle.ts`, sans clé IA.

Cas (14, cf. spec §Testing) : création de remise à la délivrance, nouvelle remise au renouvellement, `latestDelivery` (tie-break id D5), verdict accepté, refus sans motif rejeté, motif hors catégories rejeté, remplacement du verdict (D2), feedback sur `draft`/`archived` rejeté (409), feedback sans remise rejeté (D7), stats + taux (D6), groupements, ventilation motifs, invariant « pas de ligne créée par un feedback », troncature `details`.

Vérification : `cd backend && npx tsx scripts/verifyAcceptance.ts` (14/14, cible minimale 14) **et** `npx tsx scripts/verifyLifecycle.ts` inchangé (35/35) + `npx tsx scripts/verifyConformity.ts` (40/40).

### M3 — Hooks pipeline + endpoints utilisateur (backend)

Fichiers : `backend/src/routes/documents.ts`

1. **`POST /:id/deliver`** : après `deliverDocument` → `createDelivery(doc.id)`.
2. **`POST /:id/generate`** : quand `nextStatus === 'renewed'` → `createDelivery(docId)` (D1 — un renouvellement est une nouvelle remise).
3. **`POST /:id/feedback`** (Zod, `requireAuth`) : `{ accepted: z.boolean(), rejection_reason: z.enum(REJECTION_REASONS).optional(), details: z.string().max(500).optional() }` ; garde-fous → 404 (document), 409 (statut non délivré/renouvelé ou sans remise), 400 (`accepted=false` sans motif) ; fail-open (D8) : en cas d'erreur inattendue → 500 avec message, aucun changement de statut.
4. **`GET /:id`** : ajouter `delivery` (dernière remise, D5) — `null` si aucune.

Vérification : `npm --prefix backend run typecheck` + `npx tsx scripts/verifyAcceptance.ts` + smoke curl (deliver → remise, feedback ok / 409 / 400).

### M4 — Endpoints admin + instrumentation

Fichiers : `backend/src/routes/admin.ts`

1. **`GET /api/admin/deliveries`** (Zod non requis — lecture) : `stats` (total, answered, accepted, rejected, rate D6), `by_type` (nom, comptes, taux), `by_country` (pays, comptes, taux), `by_variant` (variant_label via `variantLabel()`, comptes, motifs — signal d'enrichissement B1+B2), `rejection_reasons` (ventilation), `recent` (15 derniers verdicts : utilisateur, type, pays, motif, détail, date).
2. **`GET /api/admin/overview`** : ajouter `acceptance: { answered, accepted, rate }` (global, D6).

Vérification : `npm --prefix backend run typecheck` + smoke curl.

### M5 — Frontend

Fichiers : `frontend/src/lib/types.ts`, `frontend/src/pages/DocumentView.tsx`, `frontend/src/pages/admin/AdminDeliveries.tsx` (NOUVEAU), `frontend/src/App.tsx`, `frontend/src/pages/admin/AdminLayout.tsx`, `frontend/src/locales/fr.json`, `frontend/src/locales/en.json`, `frontend/src/lib/trDb.ts`

1. **Types** : miroir `RejectionReason`, `Delivery`, `AcceptanceStats`.
2. **`DocumentView.tsx`** : carte sondage visible quand statut `delivered`/`renewed` et non archivé :
   - pas de verdict → « Votre document a-t-il été accepté ? » + boutons Oui/Non ; refus → select motif fermé (libellés trDb `rej:`) + détail libre + envoi ;
   - verdict posé → bandeau (Accepté / Refusé — motif) + « Corriger » (re-ouvre le formulaire) ;
   - repliable localement (bouton fermer), n'interfère pas avec les actions B3.
3. **`AdminDeliveries.tsx`** (pattern `AdminReworkRefusals.tsx`) : cartes stats, tableaux par type/pays, ventilation motifs (barres proportionnelles), liste des rejets récents. Route `/admin/deliveries` + lien `AdminLayout` (icône `ClipboardCheck`).
4. **Locales** : `docview.acceptance.*`, `admin.acceptance.*`, `admin.nav.deliveries` (fr/en) ; `rej:*` dans `trDb.ts`.

Vérification : `npm --prefix frontend run lint` + smoke UI manuel (carte sondage 3 états, correction de verdict, page admin).

### M6 — Documentation + ROADMAP

Fichiers : `AGENT.md`, `ROADMAP.md`

1. `AGENT.md` : section « Boucle d'acceptation (B4) » — table `deliveries`, hooks délivrance/renouvellement, endpoint feedback (garde-fous, D2/D7), stats admin, vérifications.
2. `ROADMAP.md` : cocher B4 (section 8), déferrer B3/R5 (dossiers) en phase 2 restante.

Vérification : typechecks + `verifyAcceptance.ts` + démarrage serveur (migration sans erreur).

---

## Architecture (diagramme)

```
                          deliveries (DONNÉE tracée)
      deliver ──> deliverDocument ──> createDelivery(docId) ─┐
      renew   ──> generate(renewed) ─> createDelivery(docId) ┤  (D1 : une ligne par période)
                                                            ▼
      POST /:id/feedback ──> recordFeedback() ──> UPDATE dernière remise (D2/D5/D7)
                                                            ▼
      GET /admin/deliveries ──> acceptanceStats() ──> taux (D6) + by_type/pays/variant + motifs
      GET /admin/overview ──> acceptance { answered, accepted, rate }
      RÈGLES = code verrouillé (acceptance.ts) — catégories fermées, comptage déterministe
```

## Registre d'erreurs (Section 2)

| Codepath | Erreur | Exception | Rescue | User voit |
|---|---|---|---|---|
| `createDelivery` | INSERT échoue | `SqliteError` | Log `[acceptance] delivery-failed`, le cycle de vie poursuit (D8) | Rien (document délivré normalement, pas de sondage) |
| `recordFeedback` | Document non délivré/renouvelé | — | 409 avec message | Erreur visible, aucun changement |
| `recordFeedback` | Aucune remise | — | 409 (D7) | Erreur visible |
| `recordFeedback` | `accepted=false` sans motif | — | 400 (Zod + garde) | Erreur visible |
| `recordFeedback` | UPDATE échoue | `SqliteError` | 500 avec message (D8) | Erreur visible, verdict non posé |
| `acceptanceStats` | Erreur SQL | `SqliteError` | 500 (admin), log | Erreur visible |

Aucun `catch` générique : chaque rescue est nommé et loggé avec contexte (doc id, user id).

## Modes de défaillance (registre)

| Codepath | Failure | Rescued? | Test? | User voit | Loggé? |
|---|---|---|---|---|---|
| Délivrance sans remise | INSERT KO | Oui (D8) | — | Pas de sondage | Oui |
| Feedback sur document sans remise | Donnée absente | Oui (D7) | Oui (cas 9) | 409 | Non requis |
| Verdict refusé sans motif | Entrée invalide | Oui | Oui (cas 5) | 400 | Non requis |
| Deux remises ambiguës | Tie-break | Oui (D5) | Oui (cas 3) | Dernière remise (id max) | Non requis |
| Taux trompeur | Dénominateur | Oui (D6) | Oui (cas 10) | Taux sur verdicts | Non requis |

Aucun CRITICAL GAP : aucun chemin « RESCUED=N + USER SEES=Silent ».

## Tests — ambition

- **Test de 2 h du matin** : `verifyAcceptance.ts` 14/14 + `verifyLifecycle.ts` 35/35 + `verifyConformity.ts` 40/40 + typechecks → confiance de shipper.
- **Test hostile** : feedback sur document archivé, sur brouillon, sans remise, motif hors catégories, verdict double (remplacement), détail géant (troncature).
- **Chaos** : erreur SQL pendant `createDelivery` → le document est délivré quand même (fail-open D8).
- **Flakiness** : aucune (aucun temps/aléa/réseau dans les tests ; les dates utilisent `datetime('now')` SQL).
- **Pyramide** : unitaires nombreux (service), intégration API (smoke curl M3/M4), E2E absent (convention projet).

## Déploiement & rollback

1. Migration `db.ts` (table additive, zéro downtime) → déployer backend.
2. Déployer frontend (carte sondage invisible tant qu'aucune remise n'existe).
3. Les documents délivrés **avant** B4 n'ont pas de remise → pas de sondage (rétrocompat). Les nouvelles délivrances/renouvellements créent la remise.
4. **Post-deploy (5 min)** : vérifier `verifyAcceptance.ts`, un deliver → remise visible dans `/api/admin/deliveries`, un feedback → stats mises à jour, overview `acceptance` présent.
5. **Rollback** : retirer les hooks `createDelivery` (plus de nouvelles remises, données existantes conservées) ou `git revert` ; migration additive sans rollback nécessaire.

## Hors périmètre (déféré)

- **Enrichissement semi-automatique des variants** depuis les rejets (écriture toujours validée par un admin) — phase 3.
- **Relance du sondage par e-mail** (mailer existant) — phase 3.
- **Taux d'acceptation public** (Landing/Pricing) — après validation de la donnée.
- **B3/R5 — dossiers/bundles** — reste déféré (phase 2).

## Ce qui existe déjà (réutilisé)

- `deliverDocument` / statuts `delivered`/`renewed` (`services/lifecycle.ts`) — points de hook `createDelivery`.
- `documents.format_variant_id` / `format_variant_id` stocké (B1+B2) — référence de la remise.
- `variantLabel` (`services/conformity.ts`) — libellé des variants dans l'admin.
- Pattern routes admin + Zod (`routes/admin.ts`), `requireAuth`/`requireAdmin` (`middleware/auth.ts`).
- UI kit (`Modal`, `Field`, `Button`, `Toast`), pattern `AdminReworkRefusals.tsx`, `trDb.ts` (libellés DB), locales fr/en.
- `verifyLifecycle.ts` — pattern des tests scripts.

## Definition of done (B4)

1. `verifyAcceptance.ts` 14/14 (cible minimale 14) ; `verifyLifecycle.ts` 35/35 et `verifyConformity.ts` 40/40 inchangés ;
2. typechecks backend + frontend verts, locales valides ;
3. une délivrance → remise créée ; un renouvellement → nouvelle remise ; feedback → verdict posé/remplacé avec garde-fous (404/409/400) ;
4. `/api/admin/deliveries` : stats, groupements, motifs, rejets récents ; `/api/admin/overview` : `acceptance` ;
5. carte sondage dans `DocumentView` (3 états + correction) et page admin fonctionnelle (smoke testé) ;
6. AGENT.md et ROADMAP.md à jour.
