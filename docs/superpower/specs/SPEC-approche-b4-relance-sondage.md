# SPEC: Relance du sondage d'acceptation par e-mail (Approche B, B4 — phase 3)

Statut : PRÊTE POUR IMPLÉMENTATION · Branche cible : `feature/relance-sondage` · Auteur : revue CEO + brainstorm
Dépend de : B4 (`SPEC-approche-b4-boucle-acceptation.md`, table `deliveries` + verdict), `services/mailer.ts` (SMTP + repli console), pattern `sweepGraceExpirations` (`services/notifications.ts`, index.ts).
Contexte : B4 collecte le verdict post-livraison, mais rien ne pousse l'utilisateur à répondre : les documents délivrés sans verdict restent sans retour indéfiniment, le KPI « acceptés / générés » manque de dénominateur.

## Overview

Un balayage périodique (au démarrage du serveur puis toutes les 30 minutes, comme `sweepGraceExpirations`) identifie les **remises sans verdict** plus anciennes que `acceptance_reminder_days` jours (réglage admin, 0 = désactivé) et envoie à leur propriétaire un **e-mail de relance** du sondage. Une remise n'est relancée **qu'une seule fois** (colonne `deliveries.reminded_at`), et uniquement si le document est en période de validité (`delivered`/`renewed`, non archivé) et sans verdict.

Même philosophie que la série B : le **builder de l'e-mail est pur** (testable sans SMTP), les **critères d'éligibilité sont du code verrouillé**, le réglage du délai est de la donnée admin. Aucun coût en crédits, aucune modification du cycle de vie.

## Problem Statement

- Le taux d'acceptation (B4) se calcule sur les **verdicts renseignés** ; or la plupart des remises restent sans verdict : l'utilisateur délivre son document, puis ne revient jamais le marquer.
- Sans relance, le numérateur (acceptés) et le dénominateur (verdicts) sont sous-alimentés, et le signal d'enrichissement des variants (phase 3 précédente) manque de volume.
- L'infrastructure e-mail existe déjà (SMTP configurable + repli console en dev) : la relance est un ajout de surface minimal.

## Goals

1. Envoyer **un** e-mail de relance par remise sans verdict, `acceptance_reminder_days` jours après la remise (0 = désactivé).
2. Ne relancer que les documents en période de validité (`delivered`/`renewed`, non archivé) et sans verdict (`accepted IS NULL`).
3. Ne jamais re-relancer une remise déjà relancée (`reminded_at` posé après envoi réussi ; un échec d'envoi laisse la remise éligible pour le prochain balayage).
4. Builder d'e-mail **pur** (sujet + corps, nom du document, type, délai) — testable sans SMTP.
5. Exposer le réglage `acceptance_reminder_days` dans les paramètres admin (section sondage).
6. Écrire une suite de tests `verifyReminder.ts` (pattern `verifyAcceptance.ts`, sans IA, envoi enregistré par injection).

## Non-Goals

- **Plusieurs relances** (escalade J+7 / J+21) : une seule relance par remise dans cette phase (l'escalade peut s'ajouter plus tard).
- **Notifications in-app** : la relance est un e-mail ; la carte de sondage existe déjà dans `DocumentView`.
- **Lien profond vers le document** : les e-mails du produit ne contiennent pas de liens (aucune config d'URL publique) — l'utilisateur est invité à se connecter.
- **Impact sur le cycle de vie / les crédits / le KPI** : couche additive, aucun changement de statut ni de comptage.
- **Relance des documents délivrés avant B4** : seules les remises de la table `deliveries` sont éligibles.

## User Stories

- **En tant qu'utilisateur**, je reçois un e-mail « Votre document « … » a-t-il été accepté ? » quelques jours après ma délivrance, et je réponds en 2 clics depuis mon compte.
- **En tant qu'admin**, je règle le délai de relance (jours) depuis les paramètres — 0 pour désactiver.
- **En tant que développeur**, je teste l'éligibilité, le builder et le balayage sans SMTP (`verifyReminder.ts`).

## Technical Details

### 1. Data model (`backend/src/db.ts`)

Migration additive via `columnExists` (pattern existant) :

```ts
if (!columnExists('deliveries', 'reminded_at')) {
  db.exec(`ALTER TABLE deliveries ADD COLUMN reminded_at TEXT`);
}
```

`reminded_at` = date du dernier (et seul) e-mail de relance de la remise ; NULL = jamais relancée.

### 2. Réglage (`backend/src/services/settings.ts`, `data/seed.ts`, `routes/admin.ts`)

- `acceptance_reminder_days` : défaut `'7'`, 0 = désactivé. Ajouté aux `DEFAULTS`, au seed et au schéma `PATCH /api/admin/settings` (`z.number().int().min(0).max(3650)`).
- `Settings` (types backend + frontend) : `acceptance_reminder_days: number`.

### 3. Service — `backend/src/services/acceptance.ts` (extension)

- `pendingAcceptanceReminders(days: number): PendingReminder[]` — sélection SQL verrouillée :
  `accepted IS NULL AND feedback_at IS NULL AND reminded_at IS NULL`, document `delivered`/`renewed`, `created_at <= datetime('now', '-N days')`. Jointures pour `doc_title`, `type_name`, `user_name`, `user_email`.
- `markDeliveryReminded(deliveryId)` — `UPDATE deliveries SET reminded_at = datetime('now')`.
- `sweepAcceptanceReminders(days?, sender?)` :
  - `days` par défaut = réglage (0 → retour 0) ; `sender` injectable (tests) sinon `sendMail` ;
  - pour chaque remise éligible : envoi (fire-and-forget avec `.catch` loggé `[acceptance] reminder-failed`) puis `markDeliveryReminded` **uniquement si l'envoi n'a pas levé** — un échec laisse la remise éligible au prochain balayage ;
  - renvoie le nombre d'e-mails envoyés.

### 4. E-mail — `backend/src/services/mailer.ts` (extension)

- `buildAcceptanceReminderMail(opts)` — **pur** : sujet `Votre document « {titre} » a-t-il été accepté ?`, corps en français (nom, titre, type éventuel, délai, consignes « répondez en 2 clics », signature `L’équipe {siteName}`), HTML escapé. Même style que `buildAccountWarningMail`.
- `sendAcceptanceReminderEmail(opts)` — enveloppe `sendMail` (repli console en dev).

### 5. Scheduler (`backend/src/index.ts`)

Même pattern que le balayage des grâces : `runReminderSweep()` au démarrage puis `setInterval` 30 min, try/catch, log `[acceptance] N relance(s) envoyée(s)`.

### 6. Frontend

**`frontend/src/pages/admin/AdminSettings.tsx`** : nouvelle carte « Sondage d'acceptation (B4) » avec un champ nombre `acceptance_reminder_days` (0 = désactivé, hint explicite), chargé/sauvegardé avec le reste du formulaire.
**`frontend/src/lib/types.ts`** : `Settings.acceptance_reminder_days: number`.
**Locales** : clés `admin.settings.acceptanceReminder*` dans `fr.json`/`en.json`.

## Testing

**`backend/scripts/verifyReminder.ts`** (pattern `verifyAcceptance.ts`, sans IA — l'envoi est enregistré via le paramètre `sender`) :

1. **Builder pur** : sujet contient le titre du document ; corps contient le nom, le titre et le délai en jours ; HTML escapé (titre avec `<` ne casse pas).
2. **Éligibilité** `pendingAcceptanceReminders(7)` :
   - remise sans verdict, document `delivered`, vieille de 10 jours → éligible ;
   - document `archived` → exclu ; `generated`/`draft`/`error` → exclu ;
   - verdict posé (`accepted = 1`) → exclu ;
   - déjà relancée (`reminded_at` posé) → exclu ;
   - remise trop récente (créée aujourd'hui) → exclu ;
   - remise sans verdict, document `renewed`, vieille → éligible.
3. **Balayage** `sweepAcceptanceReminders(7, recorder)` :
   - envoie exactement à la bonne adresse avec le bon sujet ;
   - `reminded_at` posé après envoi ;
   - second balayage → 0 envoi (pas de re-relance) ;
   - `days = 0` → 0 envoi, aucun `reminded_at`.
4. **Échec d'envoi** : un `sender` qui lève ne marque pas `reminded_at` (la remise reste éligible).

Vérifications globales : `npm --prefix backend run typecheck`, `cd backend && npx tsx scripts/verifyReminder.ts` (cible ≥ 12/12), **et** `verifyEnrichment.ts` (43/43) + `verifyAcceptance.ts` (42/42) + `verifyLifecycle.ts` (35/35) + `verifyConformity.ts` (40/40) + `verifyReworkHarness.ts` (23/23) inchangés.

## Rollout

1. Migration additive (`reminded_at`) + réglage (défaut 7, désactivable) — zéro downtime.
2. Backend : builder, éligibilité, balayage, scheduler, schéma settings.
3. Frontend : champ réglage + locales.
4. Le balayage est inactif par défaut si `acceptance_reminder_days = 0` ; activé à 7 jours par défaut.
5. Rollback : retirer l'appel `runReminderSweep()` dans `index.ts` (les `reminded_at` posés restent, aucune re-relance) ou `git revert` ; migration additive sans rollback nécessaire.

## Future Work

- **Escalade multi-relances** (J+7, J+21) avec fréquence différente — nécessiterait de stocker le compteur plutôt qu'un simple `reminded_at`.
- **Lien profond** vers le document (nécessite une URL publique configurable).
- **Taux d'acceptation public** (Landing/Pricing) — le volume de verdicts augmenté par la relance rendra le chiffre plus fiable.

## Open Questions

1. **Une seule relance** (choix retenu — simple, `reminded_at` suffit) vs escalade multi-relances ?
2. **Seuil par défaut** : 7 jours (choix retenu) vs 14 — dépend de la durée d'instruction des administrations ?
3. **Documents expirés** : une remise sur un document expiré est-elle encore relancée (choix retenu : oui, tant que `delivered`/`renewed` — l'utilisateur peut avoir remis physiquement) vs exclure les expirés ?
