# SPEC: Boucle d'acceptation réelle — livraisons et sondage post-livraison (Approche B, B4)

Statut : PRÊTE POUR IMPLÉMENTATION · Branche cible : `feature/boucle-acceptation` · Auteur : revue CEO + brainstorm
Dépend de : ROADMAP.md (approche B, B4), B1+B2 (`SPEC-approche-b-conformite-documentaire.md`), B3 (`services/lifecycle.ts`)
Contexte : la couture B4 est déjà en place — `documents.conformity_score`, `documents.format_variant_id`, statuts `delivered`/`renewed` (B3).

## Overview

Le KPI produit d'AfroDocs est **documents acceptés / documents générés**. B1+B2 ont construit la couche *prédictive* (validateur de conformité avant livraison) et B3 le cycle de vie (délivrance, expiration, renouvellement). Il manque la boucle *réelle* : savoir ce que l'administration a effectivement fait du document remis. Cette spec ajoute :

1. une table **`deliveries`** — une ligne par remise effective du document (délivrance **et** renouvellement) ;
2. un **sondage post-livraison** côté utilisateur (« Votre document a-t-il été accepté ? ») avec motifs de rejet **fermés** (structure, mentions, destinataire, registre, pièces, autre) ;
3. un **tableau de bord admin** : taux d'acceptation global et par (type, pays, variant), ventilation des motifs de rejet, liste des rejets — pour piloter la donnée des variants (B1+B2) et le taux d'acceptation réel.

Principe directeur (hérité du harness) : le feedback est de la **donnée tracée** ; les catégories de rejet et les règles de comptage sont du **code verrouillé**. Aucune écriture automatique dans les variants : l'enrichissement reste une décision d'admin (voir Non-Goals).

## Problem Statement

- Aujourd'hui un document est « délivré » (`delivered`/`renewed`, B3) sans aucune boucle retour : personne ne sait si l'administration l'a accepté, refusé, ou pour quelle raison.
- Le score de conformité (B1+B2) est une **prédiction** ; sans mesure réelle, on ne peut ni calibrer les seuils du validateur, ni savoir si les variants de format correspondent à la réalité institutionnelle.
- Sans ce retour, le KPI « documents acceptés / documents générés » reste inatteignable : il n'y a aucun numérateur.

## Goals

1. Tracer chaque remise effective d'un document (`deliveries`), y compris les renouvellements (chaque période de validité = une remise).
2. Recueillir le verdict réel via un sondage post-livraison : `accepted` (oui/non) + `rejection_reason` (catégories fermées) + détail libre optionnel.
3. Calculer le **taux d'acceptation** (acceptés / verdicts renseignés) et le décliner par type de document, pays et variant.
4. Exposer aux admins la ventilation des **motifs de rejet** pour orienter l'écriture des variants (B1+B2) — signal, pas écriture automatique.
5. Instrumenter `GET /api/admin/overview` avec le taux d'acceptation global.
6. Écrire une suite de tests `verifyAcceptance.ts` (pattern `verifyLifecycle.ts`, sans clé IA).

## Non-Goals

- **Écriture automatique des variants depuis les rejets** : l'enrichissement semi-automatique (suggestion de spec) reste une décision d'admin. B4 produit le signal (motifs par variant) ; l'écriture est humaine, dans `AdminFormatVariants`.
- **Sondage à répétition / multiple par délivrance** : un verdict par délivrance, modifiable tant que le document est actif (voir Décisions).
- **Relance par e-mail** du sondage : hors périmètre (peut être ajouté plus tard via le mailer existant).
- **Aucun changement des statuts B3** : `delivered`/`renewed`/`archived` restent les statuts de cycle de vie ; le feedback est une couche orthogonale.
- Aucun coût en crédits, aucune sanction : le sondage est gratuit et sans conséquence sur le compte.

## User Stories

- **En tant qu'utilisateur**, quand mon document est délivré ou renouvelé, je peux indiquer en 2 clics s'il a été accepté par l'administration, et le motif si refusé.
- **En tant qu'utilisateur**, je peux corriger mon verdict tant que le document n'est pas archivé.
- **En tant qu'admin**, je vois le taux d'acceptation global, par type et par pays, et la ventilation des motifs de rejet, pour savoir où la donnée de conformité manque ou est fausse.
- **En tant qu'admin**, je vois la liste des rejets (utilisateur, document, motif, date) pour enquêter sur les cas sensibles.
- **En tant que développeur**, je peux tester la boucle d'acceptation avec des fixtures sans clé IA (`verifyAcceptance.ts`).

## Technical Details

### Architecture (diagramme)

```
                       ┌─────────────────────────────┐
                       │ deliveries (DONNÉE tracée)   │
                       │ document_id, user_id,        │
                       │ format_variant_id, accepted, │
                       │ rejection_reason, feedback_at│
                       └──────────────┬──────────────┘
                                      │
  [deliver]  deliverDocument ─────────┤──> createDelivery()  (une ligne par remise)
  [renew]    generate (renewed) ──────┘
                                      │
  [feedback] POST /documents/:id/feedback ──> recordFeedback() (verdict sur la dernière remise)
                                      │
                                      ▼
                     ┌──────────────────────────────┐
                     │ acceptanceStats() (admin)     │
                     │ taux global / par type / pays │
                     │ motifs de rejet, liste rejets │
                     └──────────────────────────────┘
  RÈGLES = CODE verrouillé (services/acceptance.ts) — catégories fermées, comptage déterministe
```

### 1. Data model (`backend/src/db.ts`)

```sql
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  format_variant_id INTEGER,          -- variant appliqué à la remise (B1+B2), NULL si absent
  accepted INTEGER,                   -- NULL = verdict non renseigné, 1 = accepté, 0 = refusé
  rejection_reason TEXT,              -- catégories fermées (ci-dessous), NULL si accepté
  details TEXT,                       -- détail libre optionnel (refus)
  feedback_at TEXT,                   -- date du dernier verdict
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id),
  FOREIGN KEY (format_variant_id) REFERENCES doc_format_variants(id)
);
CREATE INDEX IF NOT EXISTS idx_deliveries_document ON deliveries(document_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_user ON deliveries(user_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_variant ON deliveries(format_variant_id);
```

### 2. Service — `backend/src/services/acceptance.ts` (NOUVEAU)

Catégories de rejet **fermées** (code verrouillé) :

```ts
export const REJECTION_REASONS = ['structure', 'mentions', 'destinataire', 'registre', 'pieces', 'autre'] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];
```

Fonctions :

- `createDelivery(docId: number): void` — insère une remise pour le document (avec son `format_variant_id` courant). Appelée sur **délivrance** (`/deliver`) et sur **renouvellement** (génération d'un document `delivered`/`renewed`). Chaque remise = une ligne (historique complet).
- `latestDelivery(docId: number): Delivery | null` — dernière remise du document.
- `recordFeedback(docId, userId, input): Delivery` — pose le verdict sur la dernière remise **non archivée** :
  - garde-fous : le document appartient à `userId`, son statut est `delivered` ou `renewed` (le sondage n'existe que sur la période de validité), une remise existe ;
  - `accepted: true` → `rejection_reason = NULL` ; `accepted: false` → `rejection_reason` requis parmi les catégories fermées ;
  - réversible : tant que le document n'est pas archivé, un nouveau verdict **remplace** le précédent (même ligne, `feedback_at` mis à jour) — l'utilisateur peut corriger une erreur de clic ;
  - `details` facultatif, tronqué à 500 caractères.
- `acceptanceStats()` — agrégations pures côté requêtes :
  - total remises, verdicts renseignés (`accepted IS NOT NULL`), acceptés, refusés ;
  - `acceptance_rate` = acceptés / verdicts (0 si aucun) ;
  - `by_type` (par `document_types`, taux + comptes) ;
  - `by_country` (par pays du document) ;
  - `by_variant` (par `format_variant_id`, taux + comptes + motifs) — le signal d'enrichissement B1+B2 ;
  - `rejection_reasons` — ventilation des motifs (comptes par catégorie).
- `rejectionReasonLabel(reason)` — clé de libellé trDb (`rej:` préfixe) pour l'UI fr/en.

### 3. Endpoints

**Côté utilisateur** (`backend/src/routes/documents.ts`) :

| Méthode | Route | Corps | Comportement |
|---|---|---|---|
| `POST` | `/api/documents/:id/feedback` | `{ accepted: boolean, rejection_reason?: 'structure'\|'mentions'\|'destinataire'\|'registre'\|'pieces'\|'autre', details?: string }` | Verdict sur la dernière remise ; 409 si statut non délivré/renouvelé ou sans remise ; 400 si `accepted=false` sans motif |
| `GET` | `/api/documents/:id` | — | ajoute `delivery: { id, accepted, rejection_reason, details, feedback_at, created_at } \| null` (dernière remise) |

**Côté admin** (`backend/src/routes/admin.ts`) :

| Méthode | Route | Comportement |
|---|---|---|
| `GET` | `/api/admin/deliveries` | `{ stats: { total, answered, accepted, rejected, acceptance_rate }, by_type, by_country, by_variant, rejection_reasons, recent: [rejets récents avec utilisateur + document + motif + date] }` |
| `GET` | `/api/admin/overview` | ajoute `acceptance: { answered, accepted, rate }` (global) |

### 4. Frontend

**`frontend/src/lib/types.ts`** : miroir `RejectionReason`, `Delivery`, `DeliveryFeedbackInput`, `AcceptanceStats`.

**`frontend/src/pages/DocumentView.tsx`** : carte « Avez-vous déjà remis ce document ? » affichée quand le statut est `delivered` ou `renewed` (période de validité active) :
- si aucune remise renseignée : deux boutons « Oui, accepté » / « Non, refusé » + (si refus) sélecteur de motif fermé + champ détail + envoi ;
- si verdict posé : bandeau récapitulatif (Accepté / Refusé — motif) + bouton « Corriger » (nouveau verdict) tant que non archivé ;
- zéro friction : le sondage est repliable (`dismiss` local), n'interfère pas avec les actions existantes.

**Nouvelle page admin `frontend/src/pages/admin/AdminDeliveries.tsx`** (pattern `AdminReworkRefusals.tsx`) : cartes de stats (remises, verdicts, acceptés, refusés, taux), tableau « Taux par type » et « Taux par pays », ventilation des motifs de rejet (barres), liste des rejets récents (utilisateur, type, pays, motif, détail, date). Route `/admin/deliveries` dans `App.tsx` + lien `AdminLayout.tsx` (icône `ClipboardCheck`).

**Locales** : clés `docview.acceptance.*` et `admin.acceptance.*` dans `fr.json`/`en.json` ; libellés motifs via `trDb.ts` (préfixe `rej:`).

## Testing

**`backend/scripts/verifyAcceptance.ts`** (pattern `verifyLifecycle.ts`, sans clé IA) — fixtures : documents délivrés/renouvelés, remises créées directement via `createDelivery`.

Cas exigés :
1. `createDelivery` sur délivrance → une remise avec `format_variant_id` du document ;
2. renouvellement → une **nouvelle** remise (historique, pas de mise à jour) ;
3. `latestDelivery` renvoie la plus récente ;
4. `recordFeedback` accepté → `accepted=1`, `rejection_reason=NULL`, `feedback_at` posé ;
5. `recordFeedback` refusé sans motif → rejeté (400) ;
6. `recordFeedback` refusé avec motif fermé → posé ; avec motif hors catégories → rejeté ;
7. second verdict sur la même remise **remplace** le premier (même ligne, `feedback_at` mis à jour) ;
8. feedback sur document `draft`/`archived` → rejeté (409) ;
9. feedback sans remise → rejeté (409) ;
10. `acceptanceStats` : comptes + taux corrects sur un mix (accepté/refusé/pas de verdict) ;
11. `by_type` / `by_country` / `by_variant` : groupement correct, variant NULL regroupé « sans variant » ;
12. `rejection_reasons` : ventilation correcte des motifs ;
13. invariant : `accepted=false` sans remise → aucune ligne créée ;
14. `details` tronqué à 500 caractères.

Vérifications globales : `npm --prefix backend run typecheck`, `cd backend && npx tsx scripts/verifyAcceptance.ts` (cible ≥ 14/14), **et** `npx tsx scripts/verifyLifecycle.ts` (35/35 inchangé) + `npx tsx scripts/verifyConformity.ts` (40/40 inchangé) — les suites existantes ne doivent pas bouger.

## Rollout

1. Migration `db.ts` (table `deliveries`) — additive, zéro downtime.
2. Backend : `acceptance.ts`, hooks `createDelivery` (deliver + renew), `POST /feedback`, `GET /api/admin/deliveries`, overview étendu — déployer.
3. Frontend : types, carte sondage `DocumentView`, page `AdminDeliveries`, lien + route, locales — déployer.
4. Feature invisible pour les documents déjà délivrés avant B4 (aucune remise → pas de sondage) ; les nouvelles délivrances/renouvellements créent la remise.
5. Rollback : retirer les hooks `createDelivery` (aucune nouvelle remise) — les données collectées restent tracées.

## Future Work

- **Relance du sondage** par e-mail (mailer existant) pour les documents délivrés sans verdict.
- **Enrichissement semi-automatique des variants** : suggérer des mises à jour de spec depuis `by_variant` (motifs dominants) — écriture toujours validée par un admin.
- **Taux d'acceptation côté utilisateur** (« X % de nos documents sont acceptés du premier coup ») sur la page Tarifs / Landing — argument de vente.
- **R5 — dossiers/bundles** : le verdict peut devenir une propriété de dossier.

## Open Questions

1. **Verdict réversible** : autoriser la correction tant que non archivé (choix retenu, simplicité) vs verdict verrouillé après pose (exactitude d'audit) ?
2. **Renouvellement** : une nouvelle remise à chaque renouvellement (choix retenu — chaque période de validité est une remise) vs une seule remise par document ?
3. **Détail libre (`details`)** : visible dans l'admin brut (choix retenu) vs structuré uniquement ?
4. **Affichage du taux d'acceptation côté consommateur** : à activer dès B4 ou après validation de la donnée (éviter un chiffre faible visible publiquement) ?
