# PLAN: Relance du sondage d'acceptation par e-mail (B4, phase 3)

Statut : PRÊT POUR EXÉCUTION · Branche cible : `feature/relance-sondage` · Base : `main` (e020335)
Spec de référence : `docs/superpower/specs/SPEC-approche-b4-relance-sondage.md`
Mode de revue : **SELECTIVE EXPANSION** — scope de la spec conservé + durcissements de la revue CEO.

---

## Décisions de revue (prises dans ce plan, réversibles)

| # | Décision | Choix | Alternative |
|---|---|---|---|
| D1 | Fréquence de relance | **Une seule relance par remise** (`deliveries.reminded_at`) | Escalade multi-relances (compteur) |
| D2 | Délai | Réglage admin `acceptance_reminder_days`, défaut **7**, **0 = désactivé** | Constante de code |
| D3 | Éligibilité | `accepted IS NULL AND feedback_at IS NULL AND reminded_at IS NULL`, document `delivered`/`renewed` (non archivé) | Relancer aussi les archivés (rejeté : inutile) |
| D4 | Marqueur d'envoi | `reminded_at` posé **uniquement si l'envoi n'a pas levé** — un échec laisse la remise éligible au prochain balayage | Marquer avant envoi (perte silencieuse) |
| D5 | Scheduler | Démarrage + `setInterval` 30 min (pattern `sweepGraceExpirations`), fire-and-forget | Cron externe |
| D6 | Testabilité | `sender` injectable dans `sweepAcceptanceReminders` (les tests enregistrent les e-mails, jamais de SMTP) | Mocker le module mailer |
| D7 | Builder | `buildAcceptanceReminderMail` **pur**, même style que `buildAccountWarningMail` (HTML escapé) | Mail inline dans le sweep |
| D8 | Lien profond | **Aucun lien** dans l'e-mail (les e-mails du produit n'en ont pas ; pas d'URL publique configurée) | Config d'URL frontend (surface) |

---

## Milestones

### M0 — Conventions (5 min)

- Branche `feature/relance-sondage` depuis `main` (e020335). Conventions inchangées (imports `.js`, Zod, `{ error }`, locales fr/en).

### M1 — Données : colonne + réglage

Fichiers : `backend/src/db.ts`, `backend/src/services/settings.ts`, `backend/src/data/seed.ts`, `backend/src/types.ts`, `backend/src/routes/admin.ts`

1. `db.ts` : migration `deliveries.reminded_at` (via `columnExists`).
2. `settings.ts` : `DEFAULTS.acceptance_reminder_days = '7'` + `getSettings().acceptance_reminder_days`.
3. `seed.ts` : écrit le réglage au premier seed (cohérence avec les autres réglages).
4. `types.ts` (backend) + `frontend/src/lib/types.ts` : `Settings.acceptance_reminder_days: number`.
5. `routes/admin.ts` : schéma `PATCH /api/admin/settings` + `setSetting('acceptance_reminder_days', ...)`.

Vérification : `npm --prefix backend run typecheck`.

### M2 — Builder d'e-mail pur (TDD)

Fichiers : `backend/src/services/mailer.ts`

`buildAcceptanceReminderMail({ userName, userEmail, siteName, docTitle, typeName?, days })` :
- sujet : `Votre document « {docTitle} » a-t-il été accepté ?` ;
- corps : bonjour, rappel du document délivré il y a `days` jours, consigne « répondez en 2 clics » (connectez-vous, ouvrez le document, indiquez oui/non + motif en cas de refus), signature ;
- HTML : même structure que les autres builders, `escapeHtml` sur toutes les valeurs.

`sendAcceptanceReminderEmail(opts)` : enveloppe `sendMail`.

Vérification : `npm --prefix backend run typecheck`.

### M3 — Éligibilité + balayage (backend)

Fichiers : `backend/src/services/acceptance.ts`, `backend/src/index.ts`

1. `pendingAcceptanceReminders(days)` : sélection SQL (D3) — jointures documents/users/types, `created_at <= datetime('now', '-N days')`, `ORDER BY dv.id ASC`.
2. `markDeliveryReminded(deliveryId)` : UPDATE `reminded_at`.
3. `sweepAcceptanceReminders(days?, sender?)` : `days = daysOverride ?? réglage` (0 → 0) ; pour chaque remise : envoi (D6, D4), `markDeliveryReminded` si pas d'exception, log `[acceptance] reminder-failed` sinon ; renvoie le nombre d'envois.
4. `index.ts` : `runReminderSweep()` au démarrage + `setInterval` 30 min (D5), try/catch, log `[acceptance] N relance(s) envoyée(s)`.

Vérification : `npm --prefix backend run typecheck` + smoke (fixtures → sweep manuel → `reminded_at`).

### M4 — Tests `verifyReminder.ts` (ÉCRITS EN PREMIER, TDD)

Fichier : `backend/scripts/verifyReminder.ts` (pattern `verifyAcceptance.ts`, `sender` enregistreur).

Cas (cf. spec §Testing, cible ≥ 12/12) : builder (sujet/corps/HTML escapé), éligibilité (delivered/renewed éligibles ; archived/generated/draft/error exclus ; verdict posé exclu ; déjà relancée exclue ; trop récente exclue), balayage (envoi unique + `reminded_at`, second balayage = 0, `days=0` = 0, échec d'envoi sans marquage).

Vérification : `cd backend && npx tsx scripts/verifyReminder.ts` (12/12) **et** `verifyEnrichment.ts` (43/43) + `verifyAcceptance.ts` (42/42) + `verifyLifecycle.ts` (35/35) + `verifyConformity.ts` (40/40) + `verifyReworkHarness.ts` (23/23) inchangés.

### M5 — Frontend

Fichiers : `frontend/src/pages/admin/AdminSettings.tsx`, `frontend/src/lib/types.ts`, `frontend/src/locales/fr.json`, `frontend/src/locales/en.json`

1. Carte « Sondage d'acceptation (B4) » (entre Conformité et E-mail) : champ nombre `acceptance_reminder_days` (0 = désactivé) + hint.
2. Form : état initial (réglage chargé), envoi dans le `PATCH` de sauvegarde.
3. Locales `admin.settings.acceptanceReminder*` (fr/en).

Vérification : `npm --prefix frontend run lint` + smoke UI manuel (champ visible, sauvegarde).

### M6 — Documentation + ROADMAP

Fichiers : `AGENT.md`, `ROADMAP.md`

1. `AGENT.md` : section « Relance du sondage (B4 phase 3) » — `reminded_at`, `pendingAcceptanceReminders`, `sweepAcceptanceReminders` (scheduler 30 min), builder pur, réglage.
2. `ROADMAP.md` : marquer la relance **IMPLÉMENTÉE** (phase 3 restante : taux d'acceptation public).

Vérification : typechecks + `verifyReminder.ts` + démarrage serveur (migration sans erreur, sweep loggé).

---

## Registre d'erreurs (Section 2)

| Codepath | Erreur | Exception | Rescue | User voit |
|---|---|---|---|---|
| `sweepAcceptanceReminders` | Envoi SMTP échoue | `Error` | Log `[acceptance] reminder-failed`, `reminded_at` NON posé (D4) | Rien (retenté au prochain balayage) |
| `pendingAcceptanceReminders` | Erreur SQL | `SqliteError` | 500 non applicable (sweep) ; try/catch dans `index.ts` | Rien (balayage suivant) |
| `markDeliveryReminded` | UPDATE échoue | `SqliteError` | Log + e-mail déjà envoyé (remise re-relancée au prochain balayage — risque faible, D1) | Possible doublon rare |

Aucun `catch` générique : chaque rescue est nommé et loggé avec contexte (delivery id).

## Modes de défaillance (registre)

| Codepath | Failure | Rescued? | Test? | User voit | Loggé? |
|---|---|---|---|---|---|
| SMTP KO | Envoi échoué | Oui (D4) | Oui (cas échec) | Rien — retenté | Oui |
| Re-réception après envoi | Doublon e-mail | Oui (D1 : `reminded_at`) | Oui (second balayage = 0) | Aucun doublon | Non requis |
| Réglage à 0 | Relance désactivée | Oui | Oui | Rien | Non requis |
| Documents archivés/générés | Non éligibles | Oui (D3) | Oui | Rien | Non requis |

Aucun CRITICAL GAP : aucun chemin « RESCUED=N + USER SEES=Silent » (les échecs d'envoi sont loggés et retentés).

## Tests — ambition

- **Test de 2 h du matin** : `verifyReminder.ts` 12/12 + `verifyEnrichment.ts` 43/43 + `verifyAcceptance.ts` 42/42 + `verifyLifecycle.ts` 35/35 + `verifyConformity.ts` 40/40 + `verifyReworkHarness.ts` 23/23 + typechecks → confiance de shipper.
- **Test hostile** : échec d'envoi (sender qui lève) sans marquage ; re-balayage sans doublon ; réglage 0 ; statuts non éligibles ; titre avec HTML (escaping).
- **Chaos** : aucun (sweep synchrone sur SQLite, envoi fire-and-forget ; aucune date aléatoire — `datetime('now', '-N days')` SQL).
- **Flakiness** : aucune (tris et filtres déterministes ; `ORDER BY dv.id`).
- **Pyramide** : unitaires (builder), intégration DB (éligibilité + sweep avec enregistreur), E2E absent (convention projet).

## Déploiement & rollback

1. Migration additive (`reminded_at`) + réglage → déployer backend.
2. Déployer frontend (champ réglage).
3. Le sweep démarre avec le serveur (actif à 7 j par défaut, désactivable).
4. **Post-deploy (5 min)** : `verifyReminder.ts`, un sweep manuel avec fixtures → e-mail en console dev + `reminded_at` posé.
5. **Rollback** : retirer `runReminderSweep()` dans `index.ts` (les `reminded_at` posés restent — aucune re-relance) ou `git revert` ; migration additive sans rollback nécessaire.

## Hors périmètre (déféré)

- **Escalade multi-relances** (compteur plutôt que `reminded_at` simple).
- **Lien profond** dans l'e-mail (URL publique configurable).
- **Taux d'acceptation public** (Landing/Pricing) — dernière pièce de la phase 3.
- **B3/R5 — dossiers/bundles** — reste déféré (phase 2).

## Ce qui existe déjà (réutilisé)

- `deliveries` + verdict (B4) — la source d'éligibilité.
- `services/mailer.ts` : `sendMail` (SMTP + repli console), `escapeHtml`, pattern des builders purs.
- `sweepGraceExpirations` (`services/notifications.ts`) + scheduler `index.ts` — le pattern de balayage périodique.
- `settings.ts` (DEFAULTS + getSettings), seed, schéma `PATCH /api/admin/settings`.
- `AdminSettings.tsx` (formulaire de réglages), locales fr/en.
- `verifyAcceptance.ts` — pattern des tests scripts.

## Definition of done (B4 phase 3 — relance)

1. `verifyReminder.ts` 12/12 (cible minimale 12) ; `verifyEnrichment.ts` 43/43, `verifyAcceptance.ts` 42/42, `verifyLifecycle.ts` 35/35, `verifyConformity.ts` 40/40, `verifyReworkHarness.ts` 23/23 inchangés ;
2. typechecks backend + frontend verts, locales valides ;
3. réglage `acceptance_reminder_days` (défaut 7, 0 = désactivé) visible et sauvegardable dans AdminSettings ;
4. `sweepAcceptanceReminders` : éligibilité verrouillée, une relance par remise (`reminded_at`), échec d'envoi sans marquage, scheduler démarrage + 30 min ;
5. builder d'e-mail pur (sujet + corps + HTML escapé) ;
6. AGENT.md et ROADMAP.md à jour.
