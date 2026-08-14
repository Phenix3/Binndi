# AfroDocs

Générateur de documents administratifs piloté par l'IA, pensé pour les pays d'Afrique centrale, de l'Ouest, de l'Est, du Nord et australe.

**AfroDocs** permet de créer des lettres de motivation, demandes d'emploi, demandes de congé, bourses, réclamations, attestations, etc. — rédigés, adaptés au pays ciblé puis relus par une **chaîne d'agents IA spécialisés et configurables**.

## Fonctionnalités

- **Types de documents dynamiques** : les administrateurs ajoutent/modifient des types de documents (champs de formulaire, prompt système, agents assignés, coût en crédits) sans toucher au code.
- **Agents IA configurables** : rédacteur, adaptateur régional, correcteur — modèle, température, tokens max et fournisseur par agent.
- **Fournisseurs IA flexibles** : tout modèle compatible **OpenAI** (OpenAI, DeepSeek, Groq, Mistral, Ollama…) et **Anthropic** (Claude).
- **40+ pays, 5 régions** : les formules de politesse et conventions administratives sont adaptées au pays et à la région sélectionnés.
- **Système de crédits anti-spam** : chaque génération consomme des crédits (coût configurable par type). Packs de crédits, bonus d'inscription, paliers de prix, remboursement automatique en cas d'échec.
- **Gestion des utilisateurs** : rôles **admin** et **utilisateur**, activation/désactivation, ajustement des crédits.
- **Espace administrateur complet** : vue d'ensemble, utilisateurs, types de documents, agents, fournisseurs IA, packs de crédits, paramètres globaux.
- **Exports** : Markdown, HTML et **Word (.docx)**.

## Architecture

```
backend/   API Express + TypeScript + SQLite (better-sqlite3)
frontend/  SPA React + Vite + TypeScript + Tailwind CSS
```

## Démarrage rapide

### Prérequis

- Node.js ≥ 18
- npm

### Installation

```bash
npm run install:all
```

### Configuration

Le backend expose quelques variables d'environnement (optionnelles) :

| Variable | Défaut | Description |
|---|---|---|
| `PORT` | `3001` | Port de l'API |
| `DB_PATH` | `backend/data/afrodocs.db` | Chemin de la base SQLite |
| `JWT_SECRET` | valeur de dev | Secret JWT (à changer en production) |
| `ADMIN_EMAIL` | `admin@afrodocs.africa` | Compte admin créé au premier démarrage |
| `ADMIN_PASSWORD` | `Admin@2026!` | Mot de passe admin initial (à changer) |
| `FRONTEND_ORIGIN` | `*` | Origines CORS autorisées |

> Les **clés API** des fournisseurs IA ne se configurent pas par variables d'environnement : elles sont saisies dans l'espace administrateur (Fournisseurs IA) et stockées en base.

### Lancement (développement)

```bash
npm run dev
```

- Frontend : http://localhost:5173
- API : http://localhost:3001

### Production

```bash
npm run build
npm start
```

## Compte administrateur par défaut

Au premier lancement, un administrateur est créé :

- **E-mail** : `admin@afrodocs.africa`
- **Mot de passe** : `Admin@2026!`

Changez immédiatement ce mot de passe depuis l'espace administrateur → Utilisateurs.

## Configuration initiale de l'IA

1. Connectez-vous en admin → **Fournisseurs IA**.
2. Ajoutez ou modifiez un fournisseur :
   - **OpenAI-compatible** : renseignez la Base URL (ex. `https://api.openai.com/v1`, `https://api.deepseek.com/v1`) et la clé API.
   - **Anthropic** : renseignez la clé API (ex. `sk-ant-…`).
3. Activez le fournisseur et choisissez le modèle par défaut.
4. Vérifiez **Paramètres** → « Fournisseur par défaut » et « Agent rédacteur/correcteur ».
5. Les agents et types de documents préchargés sont déjà liés entre eux.

## Personnalisation

- **Nouveau type de document** : Admin → Types de documents → Nouveau type. Définissez les champs (texte, paragraphe, liste, date, nombre), le prompt système, les agents et le coût en crédits.
- **Nouvel agent** : Admin → Agents IA → Nouvel agent. Choisissez le rôle (rédacteur / adaptateur / correcteur), le fournisseur, le modèle, la température.
- **Packs de crédits** : Admin → Packs de crédits.
- **Tarification par paliers, bonus d'inscription, devise** : Admin → Paramètres.

## API (aperçu)

| Méthode | Route | Description |
|---|---|---|
| `POST` | `/api/auth/register` | Inscription |
| `POST` | `/api/auth/login` | Connexion |
| `GET` | `/api/auth/me` | Profil + solde |
| `GET` | `/api/document-types` | Types de documents actifs |
| `GET` | `/api/regions` / `/api/countries` | Catalogue géographique |
| `POST` | `/api/documents` | Créer un brouillon |
| `POST` | `/api/documents/:id/generate` | Générer (consomme des crédits) |
| `GET` | `/api/documents/:id/export?format=markdown\|html\|docx` | Exporter |
| `POST` | `/api/credits/purchase` | Acheter un pack de crédits |
| `/api/admin/*` | — | Administration (réservé admin) |

## Sécurité

- Mots de passe hachés (bcrypt), authentification JWT, rôles.
- Les clés API des fournisseurs ne sont jamais renvoyées par l'API (uniquement un indicateur `has_key`).
- Les documents sont privés : un utilisateur ne voit que ses propres documents.
- Le rendu Markdown côté client est sécurisé (aucun HTML brut injecté).

## Licence

Projet de démonstration — usage interne.
