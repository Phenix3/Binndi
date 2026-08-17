# PLAN: Enrichissement semi-automatique des variants depuis les rejets (B4, phase 3)

Statut : PRÊT POUR EXÉCUTION · Branche cible : `feature/enrichissement-variants` · Base : `main` (023dfc6)
Spec de référence : `docs/superpower/specs/SPEC-approche-b4-enrichissement-variants.md`
Mode de revue : **SELECTIVE EXPANSION** — scope de la spec conservé + durcissements de la revue CEO.

---

## Décisions de revue (prises dans ce plan, réversibles)

| # | Décision | Choix | Alternative |
|---|---|---|---|
| D1 | Écriture des variants | **Toujours validée par un admin** (endpoint dédié, jamais automatique) | Écriture automatique (rejetée : fausse donnée de conformité) |
| D2 | Extraction | **Pure et déterministe** : n-grammes 2–4 + stopwords fr/en + seuil de fréquence ≥ 2 + dédup de redondance | IA (coût, non déterministe, non testable) |
| D3 | Comptage | Un n-gramme compte **une fois par détail** (pas par occurrence) — un détail bavard ne domine pas | Par occurrence |
| D4 | Frontières de phrase | Les n-grammes **ne traversent pas** `. ! ? ;` — deux motifs dans un même détail restent séparés | N-grammes sur tout le texte |
| D5 | Candidats par motif | `mentions` → mention ; `pieces` → pièce jointe ; `destinataire` → destinataire (détail complet) ; `registre` → formule de politesse (détail complet) | Un seul type de candidat |
| D6 | Redondance candidats | Un fragment contenu dans un candidat plus long conservé est **retiré** (le plus long gagne) | Tous les fragments |
| D7 | Déduplication à l'écriture | mention/pièce : ajout **si absente** (comparaison normalisée) sinon **409** ; destinataire/formule : remplacement | Ajout silencieux de doublons |
| D8 | Traçabilité | Table d'audit `variant_suggestions` (variant, kind, valeur, admin, date) + `already_applied` dérivé (spec + audit) | Simple log console |

---

## Milestones

### M0 — Conventions (5 min)

- Branche `feature/enrichissement-variants` depuis `main` (023dfc6).
- Conventions : imports `.js` (NodeNext), Zod pour les entrées, réponses `{ error }` en français, requêtes préparées, locales fr/en.

### M1 — Fondations données + extraction pure

Fichiers : `backend/src/db.ts`, `backend/src/types.ts`, `backend/src/services/enrichment.ts` (NOUVEAU), `backend/src/services/conformity.ts` (export)

1. **`db.ts`** : table `variant_suggestions` (DDL spec §1) + index `variant`.
2. **`types.ts`** (backend) : `EnrichmentKind`, `VariantCandidate { kind, value, frequency, already_applied }`, `EnrichmentSample { details, feedback_at }`, `VariantEnrichmentGroup { variant_id \| null, document_type_id, type_name \| null, country, region, institution_kind \| null, verified, is_active, total_rejections, by_reason, candidates, samples }`, `VariantSuggestion`.
3. **`conformity.ts`** : exporter `FormatVariantRow` + `parseVariantRow` (réutilisés par l'enrichissement — une seule source de parsing).
4. **`enrichment.ts`** — extraction pure `extractCandidatePhrases(details, minFrequency = 2, maxResults = 8)` (D2/D3/D4/D6) :
   - normalise via `normFragment`, découpe en phrases, n-grammes 2–4, bords non-stopword, fréquence ≥ seuil, longueur 4–160, redondance retirée, tri fréquence puis longueur.

Vérification : `npm --prefix backend run typecheck`.

### M2 — Tests de l'extraction (ÉCRITS EN PREMIER, TDD)

Fichier : `backend/scripts/verifyEnrichment.ts` (NOUVEAU) — pattern `verifyAcceptance.ts`, sans clé IA.

Cas (6, cf. spec §Testing 1–6) : fréquence multi-détails, stopwords en bordure, seuil `minFrequency`, redondance (le plus long gagne), détail vide, frontières de phrase.

Vérification : `cd backend && npx tsx scripts/verifyEnrichment.ts` (cible ≥ 6/6 à ce stade).

### M3 — Agrégation `rejectionInsights` + application (backend)

Fichiers : `backend/src/services/enrichment.ts`, `backend/src/routes/admin.ts`

1. **`rejectionInsights(limit = 30)`** : requête des rejets (motif + détails + variant + type + pays), groupement par variant (D8) et par (type × pays) pour les rejets sans variant, comptes par motif, échantillons (≤ 20), candidats par motif (D5), `already_applied` (spec + audit, D8).
2. **`applyVariantSuggestion(variantId, kind, value, adminId)`** : garde-fous 404/400 (vide, kind, trop long, liste pleine), dédup 409 (D7), mise à jour du spec normalisé + `updated_at`, INSERT audit `variant_suggestions` (D8).
3. **Routes** : `GET /api/admin/enrichment` → `{ groups }` ; `POST /api/admin/enrichment/apply` (Zod `{ variant_id: number, kind: z.enum([...]), value: string }`) → `{ format_variant, suggestion }`.

Vérification : `npm --prefix backend run typecheck` + smoke curl (rejets fixtures → insights ; apply ok / 409 / 400 / 404).

### M4 — Tests d'intégration (backend)

Fichier : `backend/scripts/verifyEnrichment.ts` (suite complète, cible ≥ 13/13)

Cas (7–13, cf. spec §Testing) : groupement par variant + comptes, candidats mention/pièce, rejet sans variant (couverture), application mention (spec + audit + `updated_at`), garde-fous (doublon 409, vide 400, kind invalide 400, variant inconnu 404, trop long 400), pièce jointe / destinataire / formule, `already_applied` après application.

Vérification : `cd backend && npx tsx scripts/verifyEnrichment.ts` (13/13) **et** `verifyAcceptance.ts` (42/42) + `verifyLifecycle.ts` (35/35) + `verifyConformity.ts` (40/40) inchangés.

### M5 — Frontend

Fichiers : `frontend/src/lib/types.ts`, `frontend/src/pages/admin/AdminEnrichment.tsx` (NOUVEAU), `frontend/src/App.tsx`, `frontend/src/pages/admin/AdminLayout.tsx`, `frontend/src/locales/fr.json`, `frontend/src/locales/en.json`

1. **Types** : miroir `EnrichmentKind`, `VariantCandidate`, `EnrichmentSample`, `VariantEnrichmentGroup`.
2. **`AdminEnrichment.tsx`** (pattern `AdminDeliveries.tsx`) : cartes par groupe (libellé + badge vérifié + compteur + pastilles motifs), suggestions avec boutons « Ajouter »/« Adopter » (désactivés si `already_applied`), lien « Créer un variant » pour les contextes sans variant, échantillons de détails ; rechargement après application.
3. **Route** `/admin/enrichment` (`App.tsx`) + lien `AdminLayout` (icône `Sparkles`).
4. **Locales** : `admin.enrichment.*`, `admin.nav.enrichment` (fr/en).

Vérification : `npm --prefix frontend run lint` + smoke UI manuel (page vide, cartes, application, 409 affiché).

### M6 — Documentation + ROADMAP

Fichiers : `AGENT.md`, `ROADMAP.md`

1. `AGENT.md` : section « Enrichissement des variants (B4 phase 3) » — table `variant_suggestions`, extraction pure, endpoints, `verifyEnrichment.ts`.
2. `ROADMAP.md` : marquer l'enrichissement **IMPLÉMENTÉ** (section 8/phase 3), rester « écriture toujours validée par un admin ».

Vérification : typechecks + `verifyEnrichment.ts` + démarrage serveur (migration sans erreur).

---

## Architecture (diagramme)

```
  deliveries (rejets) ──> rejectionInsights() ──> GET /api/admin/enrichment ──> AdminEnrichment
        ▲                                                        │ clic « Ajouter / Adopter »
        │                                                        ▼
  variant_suggestions (audit, D8) <── applyVariantSuggestion() <── POST /api/admin/enrichment/apply
        │                             (garde-fous 404/400/409, D7)
        └── UPDATE doc_format_variants.spec  (écriture admin, jamais automatique, D1)
  Extraction = code verrouillé (D2/D3/D4/D6) — aucun appel IA
```

## Registre d'erreurs (Section 2)

| Codepath | Erreur | Exception | Rescue | Admin voit |
|---|---|---|---|---|
| `rejectionInsights` | Erreur SQL | `SqliteError` | 500 (admin), log | Erreur visible |
| `applyVariantSuggestion` | Variant introuvable | — | 404 | Erreur visible |
| `applyVariantSuggestion` | Valeur vide / kind invalide / trop longue / liste pleine | — | 400 | Erreur visible |
| `applyVariantSuggestion` | Déjà dans le spec | — | 409 (D7) | Erreur visible |
| `applyVariantSuggestion` | INSERT audit échoue | `SqliteError` | 500, spec non modifié (transaction) | Erreur visible |

Aucun `catch` générique : chaque rescue est nommé et loggé avec contexte (variant id, kind).

## Modes de défaillance (registre)

| Codepath | Failure | Rescued? | Test? | Admin voit | Loggé? |
|---|---|---|---|---|---|
| Détails absents | Aucun candidat | Oui (groupe affiché, suggestions vides) | Oui (cas 5) | Rien à suggérer | Non requis |
| Candidat déjà appliqué | Doublon | Oui (D7 + `already_applied`) | Oui (cas 11, 13) | 409 / bouton désactivé | Non requis |
| Contexte sans variant | Écart de couverture | Oui (groupe `variant_id: null` + lien) | Oui (cas 9) | Signal + redirection | Non requis |
| Fragment bavard | Bruit | Oui (D3, D6) | Oui (cas 3, 4) | Suggestions filtrées | Non requis |

Aucun CRITICAL GAP : aucun chemin « RESCUED=N + ADMIN SEES=Silent ».

## Tests — ambition

- **Test de 2 h du matin** : `verifyEnrichment.ts` 13/13 + `verifyAcceptance.ts` 42/42 + `verifyLifecycle.ts` 35/35 + `verifyConformity.ts` 40/40 + typechecks → confiance de shipper.
- **Test hostile** : doublon mention (409), valeur vide, kind invalide, variant inconnu, valeur géante (400), fragment répété vs unique, redondance, frontière de phrase, rejet sans variant.
- **Chaos** : aucun (extraction pure, aucun temps/réseau ; les dates utilisent `datetime('now')` SQL).
- **Flakiness** : aucune (pas d'aléa, pas d'ordre implicite — tris déterministes, `ORDER BY id DESC`).
- **Pyramide** : unitaires nombreux (extraction), intégration DB (insights/apply), E2E absent (convention projet).

## Déploiement & rollback

1. Migration `db.ts` (table additive) → déployer backend.
2. Déployer frontend (page invisible si aucun rejet).
3. Les données historiques de `deliveries` alimentent immédiatement les insights.
4. **Post-deploy (5 min)** : `verifyEnrichment.ts`, page avec données réelles, apply → spec + audit visibles.
5. **Rollback** : retirer l'endpoint `apply` (l'audit reste) ou `git revert` ; migration additive sans rollback nécessaire.

## Hors périmètre (déféré)

- **Relance du sondage par e-mail** (mailer existant) — phase 3 restante.
- **Taux d'acceptation public** (Landing/Pricing) — après validation de la donnée.
- **Reformulation IA des candidats** — pré-filtre optionnel, jamais écriture.
- **B3/R5 — dossiers/bundles** — reste déféré (phase 2).

## Ce qui existe déjà (réutilisé)

- `deliveries` + motifs fermés + `details` (B4) — la source du signal.
- `doc_format_variants` + `normalizeFormatVariant` / `parseVariantRow` / `variantLabel` (B1+B2, `conformity.ts`) — la cible d'écriture.
- `normFragment` (`conformity.ts`) — normalisation partagée.
- Pattern routes admin + Zod, `requireAdmin`, UI kit, `rejectionReasonKey` (B4), locales fr/en.
- `verifyAcceptance.ts` — pattern des tests scripts.

## Definition of done (B4 phase 3)

1. `verifyEnrichment.ts` 13/13 (cible minimale 13) ; `verifyAcceptance.ts` 42/42, `verifyLifecycle.ts` 35/35, `verifyConformity.ts` 40/40 inchangés ;
2. typechecks backend + frontend verts, locales valides ;
3. `GET /api/admin/enrichment` : groupes par variant + sans variant, motifs, candidats, échantillons, `already_applied` ;
4. `POST /api/admin/enrichment/apply` : écriture spec + audit, garde-fous 404/400/409 ;
5. page `AdminEnrichment` : cartes, boutons Ajouter/Adopter, lien création de variant, rechargement (smoke testé) ;
6. AGENT.md et ROADMAP.md à jour.
