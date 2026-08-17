# SPEC: Enrichissement semi-automatique des variants depuis les rejets (Approche B, B4 — phase 3)

Statut : PRÊTE POUR IMPLÉMENTATION · Branche cible : `feature/enrichissement-variants` · Auteur : revue CEO + brainstorm
Dépend de : B4 (`SPEC-approche-b4-boucle-acceptation.md`, table `deliveries` + motifs fermés), B1+B2 (`SPEC-approche-b-conformite-documentaire.md`, table `doc_format_variants`).
Contexte : B4 collecte désormais le verdict réel (accepté/refusé + motif fermé + détail libre). Cette phase transforme ce signal en **suggestions de spec de variants**, écrites uniquement après validation d'un admin.

## Overview

Le tableau « Acceptation des documents » (B4) montre *que* les documents sont refusés (ventilation par motif), mais pas *ce qu'il manque*. Cette phase comble l'écart : pour chaque variant (ou contexte sans variant), le système agrège les **détails libres des rejets** et propose des **candidats de spec** (mentions obligatoires, pièces jointes, destinataire, formule de politesse) via une extraction **pure et déterministe** (n-grammes + stopwords, sans IA).

L'admin valide en un clic (« Ajouter » / « Adopter ») : l'écriture dans `doc_format_variants` est **toujours une décision humaine**, chaque application est **tracée** dans une table d'audit `variant_suggestions`. Aucune écriture automatique (la philosophie « RÈGLES = code verrouillé, ÉCRITURE = admin » de la série B est conservée).

## Problem Statement

- B4 produit un volume de rejets par (variant, motif) mais les **détails libres** (« il manque le numéro de récépissé », « le destinataire devrait être le Directeur Général de l'ANPE ») restent invisibles en agrégé : l'admin doit lire la liste des rejets une par une.
- B1+B2 construisent les variants à la main (3 variants seedés) : aucune boucle d'apprentissage depuis la réalité du terrain (les rejets réels).
- Sans cette boucle, le taux d'acceptation ne s'améliore pas structurellement : le même document est rejeté pour la même raison en boucle.

## Goals

1. Agréger les rejets par variant (et par contexte sans variant) avec ventilation par motif et **échantillons de détails**.
2. Extraire des **candidats de spec** déterministes depuis les détails : mentions (motif `mentions`), pièces jointes (`pieces`), destinataire (`destinataire`), formule de politesse (`registre`).
3. Appliquer un candidat au variant **uniquement sur validation admin** (endpoint dédié, garde-fous, déduplication).
4. Tracer chaque application dans `variant_suggestions` (qui, quoi, quand) et marquer les candidats déjà appliqués.
5. Signaler les contextes **sans variant** qui accumulent des rejets (écart de couverture B1+B2).
6. Écrire une suite de tests `verifyEnrichment.ts` (pattern `verifyAcceptance.ts`, sans clé IA).

## Non-Goals

- **Écriture automatique des variants** : aucune. Le système suggère, l'admin dispose.
- **Extraction par IA** : l'extraction est pure (n-grammes + stopwords + seuil de fréquence), donc déterministe et testable. Pas de coût, pas de fournisseur requis.
- **Création automatique de variants** : pour les contextes sans variant, l'admin est redirigé vers l'écran « Formats institutionnels » (création manuelle, comme aujourd'hui).
- **Analyse sémantique fine** : les candidats sont des fragments bruts (n-grammes ou détail complet), jamais reformulés par l'IA.
- **Impact sur le cycle de vie / le KPI** : couche purement additive, aucune modification de `deliveries` ni des statuts B3/B4.

## User Stories

- **En tant qu'admin**, je vois, pour chaque variant, le nombre de rejets par motif, des candidats « mention obligatoire » / « pièce jointe » extraits des détails, et j'ajoute le bon en un clic.
- **En tant qu'admin**, je vois pour les motifs `destinataire`/`registre` le libellé attendu (tiré du détail) et je l'adopte comme destinataire/formule du variant.
- **En tant qu'admin**, je vois quels contextes (type × pays) accumulent des rejets **sans qu'aucun variant n'existe** — écart de couverture à combler.
- **En tant qu'admin**, je vois la trace des suggestions appliquées (audit) et les candidats déjà appliqués sont marqués.
- **En tant que développeur**, je teste l'extraction et l'application avec des fixtures sans clé IA (`verifyEnrichment.ts`).

## Technical Details

### Architecture (diagramme)

```
  deliveries (rejets : accepted=0 + motif + details)
        │
        ▼
  rejectionInsights() ── par variant / par contexte sans variant
        │  ── by_reason (comptes)
        │  ── candidates (extraction PURE : n-grammes + stopwords + fréquence)
        │  ── samples (détails récents)
        ▼
  GET /api/admin/enrichment  ─────────────►  AdminEnrichment (UI)
                                                  │ clic « Ajouter / Adopter »
                                                  ▼
  POST /api/admin/enrichment/apply ──► applyVariantSuggestion()  (garde-fous, dédup)
        │  ── UPDATE doc_format_variants.spec  (écriture admin, jamais automatique)
        └── INSERT variant_suggestions (audit : qui, quoi, quand)
  RÈGLES = code verrouillé (services/enrichment.ts) — extraction déterministe, motifs fermés réutilisés
```

### 1. Data model (`backend/src/db.ts`)

```sql
CREATE TABLE IF NOT EXISTS variant_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  variant_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mention','attachment','recipient','closing')),
  value TEXT NOT NULL,
  applied_by INTEGER NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (variant_id) REFERENCES doc_format_variants(id) ON DELETE CASCADE,
  FOREIGN KEY (applied_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_variant_suggestions_variant ON variant_suggestions(variant_id);
```

### 2. Service — `backend/src/services/enrichment.ts` (NOUVEAU)

**Extraction pure (testable, sans DB) :**

- `extractCandidatePhrases(details: string[], minFrequency = 2, maxResults = 8): { value, frequency }[]`
  - normalise chaque détail (`normFragment` de `conformity.ts` : minuscules, sans accents) ;
  - découpe en phrases (`. ! ? ;`) — les n-grammes ne traversent pas les frontières de phrase ;
  - génère les n-grammes de longueur 2–4 ; rejette ceux qui commencent/terminent par un stopword (fr + en) ;
  - compte **une fois par détail** (pas par occurrence — évite qu'un détail bavard domine) ;
  - filtre : fréquence ≥ `minFrequency`, longueur 4–160 caractères ;
  - élimine la redondance : un fragment contenu dans un candidat plus long conservé est retiré ;
  - tri : fréquence décroissante, puis longueur décroissante.

**Agrégation (DB) :**

- `rejectionInsights(limit = 30): VariantEnrichmentGroup[]`
  - lit les rejets (`accepted = 0 AND rejection_reason IS NOT NULL`) joints aux documents/variants/types ;
  - groupe par `format_variant_id` ; les rejets **sans variant** sont groupés par (type × pays) — signal de couverture ;
  - par groupe : `total_rejections`, `by_reason` (comptes par motif fermé B4), `samples` (détails récents, ≤ 20), `candidates` ;
  - candidats par motif : `mentions` → kind `mention` ; `pieces` → kind `attachment` (via `extractCandidatePhrases`) ; `destinataire` → kind `recipient` ; `registre` → kind `closing` (valeur = détail complet distinct, fréquence = occurrences) ;
  - marque `already_applied` si la valeur est déjà dans le spec courant OU dans l'audit `variant_suggestions` (comparaison normalisée).

**Écriture (validation admin obligatoire) :**

- `applyVariantSuggestion(variantId, kind, value, adminId): { variant, suggestion }`
  - garde-fous : variant introuvable → 404 ; valeur vide → 400 ; kind hors catégories → 400 ; valeur trop longue (mention/pièce 300, destinataire 500, formule 1000) → 400 ; liste pleine (20) → 400 ;
  - mention/pièce : ajout à la liste **si absente** (dédup normalisée) sinon 409 ;
  - destinataire/formule : remplacement de la valeur ;
  - écrit le spec normalisé (`normalizeFormatVariant`), `updated_at` posé, et insère la ligne d'audit `variant_suggestions`.

### 3. Endpoints (`backend/src/routes/admin.ts`)

| Méthode | Route | Corps | Comportement |
|---|---|---|---|
| `GET` | `/api/admin/enrichment` | — | `{ groups: VariantEnrichmentGroup[] }` (triés par rejets décroissants) |
| `POST` | `/api/admin/enrichment/apply` | `{ variant_id: number, kind: 'mention'\|'attachment'\|'recipient'\|'closing', value: string }` | Applique au variant (Zod + garde-fous) ; 404/400/409 ; renvoie `{ format_variant, suggestion }` |

### 4. Frontend

**`frontend/src/lib/types.ts`** : miroir `EnrichmentKind`, `VariantCandidate`, `EnrichmentSample`, `VariantEnrichmentGroup`.

**Nouvelle page `frontend/src/pages/admin/AdminEnrichment.tsx`** (pattern `AdminDeliveries.tsx`) :
- une carte par groupe : libellé (variant ou « Sans variant » + type × pays), badge vérifié, compteur de rejets, pastilles par motif ;
- section « Suggestions » : candidats mention/pièce (valeur × fréquence + bouton « Ajouter ») et destinataire/formule (détail + bouton « Adopter ») ; `already_applied` → bouton désactivé « Déjà dans le variant » ;
- contexte sans variant : message + lien « Créer un variant » (écran Formats institutionnels) ;
- section « Détails des rejets » (échantillons récents, tronqués) ;
- après application : rechargement de la liste.

Route `/admin/enrichment` dans `App.tsx` + lien `AdminLayout.tsx` (icône `Sparkles`).

**Locales** : clés `admin.enrichment.*` et `admin.nav.enrichment` dans `fr.json`/`en.json` ; motifs via `rejectionReasonKey` existant (B4).

## Testing

**`backend/scripts/verifyEnrichment.ts`** (pattern `verifyAcceptance.ts`, sans clé IA) :

**Extraction pure :**
1. un fragment répété dans 3 détails → candidat avec fréquence 3 ;
2. stopwords en bordure retirés (« veuillez ajouter le numéro de récépissé » → « numéro de récépissé ») ;
3. seuil `minFrequency` : fragment à occurrence unique absent ;
4. redondance : « numéro de récépissé » contenu dans « numéro de récépissé de paiement » → seul le plus long reste ;
5. détail vide/garbage → aucun candidat ;
6. un fragment ne traverse pas deux phrases distinctes.

**Agrégation + application (fixtures DB) :**
7. `rejectionInsights` groupe par variant, `total_rejections` et `by_reason` corrects ;
8. candidats `mention`/`attachment` extraits depuis les détails du motif correspondant ;
9. rejet sans variant → groupe `variant_id: null` (signal de couverture) ;
10. `applyVariantSuggestion` mention → ajoutée au spec + ligne d'audit + `updated_at` posé ;
11. doublon mention → 409 ; valeur vide → 400 ; kind invalide → 400 ; variant inconnu → 404 ; trop long → 400 ;
12. pièce jointe ajoutée à `attachments` ; destinataire/formule remplacés ;
13. après application, `already_applied` = true pour le candidat correspondant (dédup spec + audit).

Vérifications globales : `npm --prefix backend run typecheck`, `cd backend && npx tsx scripts/verifyEnrichment.ts` (cible ≥ 13/13), **et** `verifyAcceptance.ts` (42/42) + `verifyLifecycle.ts` (35/35) + `verifyConformity.ts` (40/40) inchangés.

## Rollout

1. Migration `db.ts` (table `variant_suggestions`, additive) — zéro downtime.
2. Backend : `enrichment.ts`, export `parseVariantRow` depuis `conformity.ts`, endpoints `GET /api/admin/enrichment` + `POST /api/admin/enrichment/apply`.
3. Frontend : types, page `AdminEnrichment`, route + lien, locales.
4. Invisible tant qu'aucun rejet n'existe (page vide avec explication) ; les données historiques de `deliveries` sont exploitées immédiatement.
5. Rollback : retirer l'endpoint `apply` (l'audit reste) ou `git revert` ; migration additive sans rollback nécessaire.

## Future Work

- **Extraction enrichie** : passer de n-grammes bruts à une reformulation IA (optionnelle, coût) des candidats — uniquement comme pré-filtre, jamais comme écriture.
- **Seuil par motif** : paramétrer `minFrequency` par motif dans les settings (aujourd'hui constante de code).
- **R5 — dossiers/bundles** : l'enrichissement peut s'appliquer à la composition de dossier.

## Open Questions

1. **Seuil de fréquence** : 2 occurrences minimales (choix retenu — un signal doit se répéter) vs 1 (plus bavard) ?
2. **Candidats destinataire/formule** : valeur = détail complet (choix retenu — bruit maîtrisé par l'admin qui relit avant d'adopter) vs extraction n-gramme ?
3. **Audit** : table dédiée `variant_suggestions` (choix retenu — traçabilité) vs simple log ?
