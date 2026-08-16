# PLAN: Conformité documentaire — formats institutionnels par pays (B1+B2)

Statut : PRÊT POUR EXÉCUTION · Branche cible : `feature/conformite-documentaire` · Base : `main` (f030db0)
Spec de référence : `docs/superpower/specs/SPEC-approche-b-conformite-documentaire.md`
Mode de revue : **SELECTIVE EXPANSION** — scope de la spec conservé + 4 durcissements issus de la revue CEO.

---

## Décisions de revue (prises dans ce plan, réversibles)

| # | Décision | Choix | Alternative |
|---|---|---|---|
| D1 | Vocabulaire `institution_kind` | Set starter `generic\|mairie\|prefecture\|universite\|employeur\|banque` (extension libre en base) | Vocabulaire complet dès le départ |
| D2 | Seuils du score | `conform` ≥ 80, `warning` ≥ 50, sinon `nonconform` | À recalibrer sur les fixtures réelles |
| D3 | Auto-fix | **ON** par défaut (réglage `conformity_autofix`, 0 = off), max 1 itération, uniquement si variant `verified=1` | OFF par défaut |
| D4 | Ancrage factuel (R3) | **ON** en warning non bloquant | Masqué par défaut |
| D5 | **Fail-open (Finding 1)** | Toute erreur du validateur ou de l'auto-fix **ne casse jamais** la génération/rework : dégradation badge nul + log structuré. La conformité est une couche d'assurance, pas un gate. | Fail-closed |
| D6 | **Tie-break (Finding 2)** | Variant dupliqué (même type+pays+institution) → id le plus récent gagne (déterministe) | Ambigu (bug silencieux) |
| D7 | **Signal de données manquantes (Finding 3)** | Log + compteur admin « variant manquant pour (type, pays) » à chaque génération sans variant | Aveugle sur la couverture |
| D8 | **Traçabilité auto-fix (Finding 4)** | Log structuré « auto-fix appliqué / skipé (raison) » avec score avant/après | Invisible |

---

## Milestones

### M0 — Branche + conventions (10 min)

- Créer `feature/conformite-documentaire` depuis `main`.
- Rappel conventions : imports backend avec extension `.js` (NodeNext), Zod pour toutes les entrées, réponses `{ error }` en français, requêtes préparées better-sqlite3.

### M1 — Fondations données + service validateur pur (backend)

Fichiers : `backend/src/db.ts`, `backend/src/types.ts`, `backend/src/services/conformity.ts` (NOUVEAU)

1. **`db.ts`** : table `doc_format_variants` (DDL de la spec §1) + index `idx_format_variants_type` / `idx_format_variants_country` ; migrations additives `documents.conformity_score REAL` et `documents.format_variant_id INTEGER` via `columnExists`.
2. **`types.ts`** (backend) : `FormatVariantSpec` (recipient?, closing?, closing_register?, required_mentions[], attachments[], subject_prefix?, content_overrides), `FormatVariant`, `ConformityCheck { id, label, passed, severity: 'error'|'warning' }`, `ConformityReport { score, status: 'conform'|'warning'|'nonconform', checks, suggestions, grounded_facts }`, `ConformitySummary { score, status, variant_name, verified } | null`.
3. **`conformity.ts`** — fonctions pures uniquement (aucune requête DB dans la validation) :
   - `normalizeFormatVariant(raw)` : clamps/coerce (pattern `normalizeTemplateConfig`), défauts ;
   - `resolveFormatVariant(docTypeId, country, region, institutionKind)` : requête DB, priorité (type,pays,institution) > (type,pays) > (type,région) > (type,NULL) ; `is_active=1` ; **tie-break id le plus récent** (D6) ;
   - `validateConformity(content, variant, data, template)` : checks `recipient` (fragment normalisé ≥ 4 car., minuscules sans accents), `closing` (fragment OU formule de politesse détectée), `required_mentions` (chacune dans body+subject), `structure` (délègue `validateReworkContent`), `facts` (R3/D4 : dates/montants/références extraits croisés avec `data`, warning) ; score pondéré (seuils D2) ;
   - `buildConformityInstruction(report)` : suggestions → instruction ciblée en français, jamais « réécris tout » ;
   - `CONFORMITY_FIX_PROMPT` (constante verrouillée, spec §3) + `parseConformityFixResponse` (réutilise le pattern `parseReworkResponse`) ;
   - `runConformityFix(content, report, type)` : provider via agent writer ou défaut, `temperature: 0.2`, max 1 itération, re-validation, **garde anti-régression** : si score n'améliore pas ou structure cassée → conserve l'original (D5).

Vérification : `npm --prefix backend run typecheck`.

### M2 — Tests du validateur (ÉCRITS EN PREMIER, TDD)

Fichier : `backend/scripts/verifyConformity.ts` (NOUVEAU) — pattern `verifyReworkHarness.ts`, sans clé IA.

Cas (fixtures 3 variants : Cameroun/employeur, Burkina/mairie, générique) :
1. Lettre complète + variant complet → `conform`, score ≥ 80 ;
2. Destinataire absent → `nonconform`/`warning`, check `recipient` échoué ;
3. Closing absent → check `closing` échoué ;
4. Mention obligatoire absente → check `mention` échoué (error) ;
5. Date fantaisiste → warning `facts` (R3) sans bloquer ;
6. Structure cassée (section manquante) → error `structure` ;
7. Contenu vide → rejeté par `validateReworkContent` ;
8. Gabarit générique avec marqueurs `::` → error ;
9. Fragment ambigu du recipient (accents/casse) → normalisation OK ;
10. Mention partielle (fragment) → passe si fragment significatif ;
11. Variant `verified=0` → pas de badge « conforme » (status plafonné à warning) ;
12. Résolution : priorité (type,pays,inst) > (type,pays) > (type,région) > (type,NULL) ; pays non couvert → `null` ;
13. **Tie-break** : 2 variants (type,pays) → id le plus récent (D6) ;
14. **Spec corrompue** (JSON admin invalide) → `normalizeFormatVariant` défauts, pas de crash ;
15. **Contenu non latin** (arabe/cyrillique) → checks sans crash ;
16. **Garde anti-régression** : `buildConformityInstruction` ne contient jamais « réécris »/« refais entièrement » ; garde `worseThan` (score après fix < avant → garde l'original).

Vérification : `cd backend && npx tsx scripts/verifyConformity.ts` (40/40, cible minimale 16) **et** `npx tsx scripts/verifyReworkHarness.ts` inchangé (23/23) — le harness ne doit pas bouger.

### M3 — Intégration pipeline + rework (backend)

Fichiers : `backend/src/services/generator.ts`, `backend/src/services/rework.ts`, `backend/src/routes/documents.ts`

1. **`generator.ts`** : après l'étape reviewer → si réglage `conformity_autofix` (D3) et variant résolu `verified=1` → `validateConformity` → si `status !== 'conform'` → `runConformityFix` (max 1) → re-validation ; rapport final stocké (`conformity_score`, `format_variant_id`) via UPDATE documents. Aucun variant → log « variant manquant » (D7) + score NULL.
2. **`rework.ts`** : `buildReworkUserPrompt` ajoute le bloc `FORMAT ATTENDU (référence) :` (recipient, closing, required_mentions, attachments) quand un variant est résolu — le `REWORK_SYSTEM_PROMPT` reste **intact** (règle d'or). `routes/documents.ts` : après `runRework` → même séquence conformité.
3. **Fail-open (D5)** : chaque étape conformité (validation, auto-fix, stockage) est enveloppée — toute exception → log `[conformity] skipped: <erreur>` et poursuite sans badge. Le coût crédits est débité une seule fois ; échec réel du flux → remboursement (invariant AGENT.md intact).
4. **Logs (D7/D8)** : `[conformity] variant=<id> status=<s> score=<n> autofix=applied|skipped(<raison>)` + `[conformity] no-variant type=<id> country=<c>`.

Vérification : `npm --prefix backend run typecheck` + `npx tsx scripts/verifyConformity.ts` + `npx tsx scripts/verifyReworkHarness.ts`.

### M4 — API admin + instrumentation

Fichier : `backend/src/routes/admin.ts`

1. CRUD `/api/admin/format-variants` (Zod, `requireAuth, requireAdmin`) : GET (filtres `document_type_id`, `country`, `verified`), POST, PUT `/:id` (partiel, `updated_at`), DELETE `/:id` (soft delete `is_active=0` si référencé).
2. `GET /api/admin/overview` : ajouter `format_coverage` (variants actifs par pays, types couverts sur 30 j) et `conformity_pass_rate` (part des documents générés avec `conformity_score >= 80` sur 30 j).
3. `GET /api/documents/:id` : renvoyer `conformity: ConformitySummary | null` (depuis score/variant stockés ; `null` si absent).

Vérification : `npm --prefix backend run typecheck` + smoke curl (round-trip CRUD, overview, document conforme).

### M5 — Frontend

Fichiers : `frontend/src/lib/types.ts`, `frontend/src/pages/admin/AdminFormatVariants.tsx` (NOUVEAU), `frontend/src/App.tsx`, `frontend/src/pages/admin/AdminLayout.tsx`, `frontend/src/pages/DocumentView.tsx`, `frontend/src/pages/admin/AdminOverview.tsx`, `frontend/src/locales/fr.json`, `frontend/src/locales/en.json`, `frontend/src/lib/trDb.ts`

1. **Types** : miroir `FormatVariantSpec`, `ConformitySummary`.
2. **`DocumentView.tsx`** : badge sous le titre — `conform` (vert, « Conforme au format attendu · variant_name »), `warning` (ambre, liste dépliante des checks + faits « à vérifier »), `nonconform` (rouge, checklist), `null` (rien, rétrocompat). Si un auto-fix a été appliqué : bandeau discret « Corrections de conformité appliquées » (transparence, §11). Tooltip « format vérifié · source » sur badge conform.
3. **`AdminFormatVariants.tsx`** (pattern `AdminDocTypes.tsx`) : table + modale (`Modal`, `Field`) — type de doc, pays (liste `countries.ts`), région, `institution_kind` (select libellés trDb), spec (recipient, closing, required_mentions textarea 1/ligne, attachments), toggle « vérifié » + `source_url`, notes. Route `/admin/format-variants` dans `App.tsx` + lien `AdminLayout.tsx`.
4. **`AdminOverview.tsx`** : 2 cartes — « Couverture des formats » et « Taux de conformité par type ».
5. **Locales** : `admin.formatVariants.*`, `document.conformity.*` (fr/en) ; libellés DB via `trDb.ts` (préfixe `conf:`).

Vérification : `npm --prefix frontend run lint` + smoke UI manuel (badge 3 états + null, CRUD admin, overview).

### M6 — Seed de démonstration + documentation

Fichiers : `backend/src/data/seedFormatVariants.ts` (NOUVEAU), `backend/src/data/seed.ts`, `AGENT.md`, `ROADMAP.md`

1. Seed idempotent (bloc gardé par comptage) : 3 variants vérifiés — lettre de motivation Cameroun/employeur, demande d'attestation Burkina/mairie, demande de bourse Sénégal/université — avec `source_url` documentée.
2. `AGENT.md` : section « Conformité documentaire » (split donnée/règles, verrouillage, D5-D8, vérifications).
3. `ROADMAP.md` : cocher B1+B2, lister B3/B4 en phase 2.

Vérification : typechecks + `verifyConformity.ts` + démarrage serveur (seed sans erreur).

---

## Architecture (diagramme)

```
                     doc_format_variants (DONNÉE, admin)
                                │ resolveFormatVariant (tie-break D6)
                                ▼
  [generate]  pipeline ──> validateConformity() ──> rapport ──> status ≠ conform && autofix
                │ (writer/localizer/reviewer)                    │ (variant verified=1, D3)
                │                                                ▼
                │                                    runConformityFix() [prompt verrouillé, t=0.2, ≤1]
                │                                                │ re-validation + garde anti-régression
                ▼                                                ▼
           UPDATE documents SET conformity_score, format_variant_id ──> badge DocumentView
                │
                └── aucune exception ne remonte (fail-open D5) : log + badge null

  [rework]  runRework ──> validateReworkContent ──> validateConformity ──> même boucle
             │
             └── FORMAT ATTENDU injecté dans le prompt UTILISATEUR (pas le system, verrouillé)
```

## Registre d'erreurs (Section 2)

| Codepath | Erreur | Exception | Rescue | User voit |
|---|---|---|---|---|
| `validateConformity` | Bug interne / spec corrompue | `TypeError`/parse | Fail-open D5 : log + badge null | Rien (document généré normalement) |
| `resolveFormatVariant` | DB indisponible | `SqliteError` | Fail-open D5 : log | Rien |
| `runConformityFix` | Échec fournisseur IA | `AiError` (502) | Garde : garde l'original, log « autofix=skipped » | Document sans badge conform (score avant) |
| `runConformityFix` | Réponse non JSON | `AiError` | Idem (garde originale) | Idem |
| Auto-fix casse la structure | `validateReworkContent` non null | — | Garde anti-régression : conserve l'original | Idem |
| Stockage score | UPDATE échoue | `SqliteError` | Fail-open D5 : log, génération poursuit | Rien |

Aucun `catch (Exception)` générique : chaque rescue est nommé, loggé avec contexte (type, pays, doc id), et le flux principal (génération/rework) n'est jamais bloqué par la couche conformité.

## Modes de défaillance (registre)

| Codepath | Failure | Rescued? | Test? | User voit | Loggé? |
|---|---|---|---|---|---|
| Génération sans variant | Données manquantes | Oui (D7) | Oui (cas 12) | Badge null | Oui |
| Validateur bugué | Crash interne | Oui (D5) | Oui (cas 14) | Rien (document normal) | Oui |
| Auto-fix échoue | IA KO | Oui | Oui (cas 16) | Score avant, pas de badge | Oui |
| Variant dupliqué | Ambiguïté | Oui (D6) | Oui (cas 13) | Badge du variant le plus récent | Non requis |
| Faux positif recipient | Rejet à tort | Partiel | Oui (cas 9-10) | Badge warning → friction | Oui (via score) |

Aucun CRITICAL GAP : aucun chemin « RESCUED=N + USER SEES=Silent ».

## Tests — ambition

- **Test de 2 h du matin** : `verifyConformity.ts` 40/40 + `verifyReworkHarness.ts` 23/23 + typechecks → confiance de shipper.
- **Test hostile** : spec corrompue + contenu non latin + variant dupliqué + mention partielle trompeuse (cas 14, 15, 13, 10).
- **Chaos** : fournisseur IA KO pendant l'auto-fix → le document généré d'origine survit et le crédit n'est pas doublement débité (cas 16 + invariant crédits).
- **Flakiness** : aucune (fonctions pures, pas de temps/aléa/réseau dans les tests).
- **Pyramide** : unitaires nombreux (validateur), intégration API (smoke curl M4), E2E absent (projet sans suite E2E — acceptable à ce stade).

## Déploiement & rollback

1. Migration `db.ts` (additive, zéro downtime, aucune donnée touchée) → déployer backend.
2. Déployer frontend (badge null tant qu'aucun variant — invisible).
3. Seeder les 3 variants de démo (M6) → feature visible de bout en bout.
4. **Post-deploy (5 min)** : vérifier `verifyConformity.ts`, overview (coverage/pass rate), un document généré avec badge conform, un sans variant (badge null), logs `[conformity]` présents.
5. **Rollback** : supprimer les variants (feature invisible immédiatement) ou `git revert` ; migrations additives sans rollback nécessaire (colonnes NULL).

## Hors périmètre (déféré)

- **B4 — boucle d'acceptation réelle** (`deliveries`, sondage post-livraison) — phase 2 ; `conformity_score`/`format_variant_id` sont la couture.
- **B3/R5 — dossiers/bundles** (composition de dossiers, légalisation) — phase 2.
- Contribution communautaire aux variants — phase 3.
- Règles de validation éditables en admin — **jamais** (verrouillage, règle d'or).

## Ce qui existe déjà (réutilisé)

- `validateReworkContent` / `parseReworkResponse` / `parseSections` / `sectionLines` (`services/rework.ts`, `services/sections.ts`) — structure + parsing.
- `normalizeTemplateConfig` (`services/templateConfig.ts`) — pattern de normalisation.
- `getAgent` / `getProvider` / `generateText` / `AiError` (`services/generator.ts`, `services/ai.ts`) — exécution IA.
- `runAgentPipeline` / `buildReworkUserPrompt` — points d'insertion.
- Admin CRUD + Zod (`routes/admin.ts`, `routes/users.ts`), `Modal`/`Field`/`Button` (UI kit), pattern `AdminDocTypes.tsx`.
- `verifyReworkHarness.ts` — pattern des tests scripts.

## Definition of done (B1+B2)

1. `verifyConformity.ts` 40/40 (cible minimale 16) et `verifyReworkHarness.ts` 23/23 inchangé ;
2. typechecks backend + frontend verts, locales valides ;
3. un document généré avec variant vérifié → badge + score stocké ; sans variant → badge null + log ;
4. auto-fix : manquement corrigé en ≤ 1 itération, jamais de régression ; échec IA → document d'origine conservé, crédit unique ;
5. CRUD admin + overview fonctionnels (smoke testé) ;
6. 3 variants seedés, AGENT.md et ROADMAP.md à jour.
