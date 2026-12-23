import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Charge `backend/.env` pour le développement local (chemin explicite pour
// fonctionner quel que soit le cwd). dotenv ne surcharge jamais une variable
// déjà définie par l'environnement : en production, les valeurs de la
// plateforme/systemd priment sur tout fichier .env résiduel.
dotenv.config({ path: path.join(__dirname, '..', '.env') });

export const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 3001),
  host: process.env.HOST || '0.0.0.0',
  jwtSecret: process.env.JWT_SECRET || 'binndi-dev-secret-change-me-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  databaseUrl: process.env.DATABASE_URL || 'postgresql://binndi:binndi@localhost:5432/binndi',
  frontendOrigin: process.env.FRONTEND_ORIGIN || '*',
  // Adresse publique (retour et confirmation des paiements). Défaut : première origine autorisée.
  publicUrl: (process.env.PUBLIC_URL || (process.env.FRONTEND_ORIGIN || '').split(',')[0].replace('*', '')).trim().replace(/\/+$/, ''),
  // Achats simulés (crédits offerts sans paiement) : jamais en production, sauf démo explicite.
  allowSimulatedPurchases: process.env.NODE_ENV !== 'production' || process.env.ALLOW_SIMULATED_PURCHASES === '1',
  defaultAdminEmail: process.env.ADMIN_EMAIL || 'admin@binndi.com',
  defaultAdminPassword: process.env.ADMIN_PASSWORD || 'Admin@2026!',
  defaultAdminName: process.env.ADMIN_NAME || 'Administrateur Binndi',
};

// Valeurs de développement — interdites telles quelles en production.
const DEV_JWT_SECRET = 'binndi-dev-secret-change-me-in-production';
const DEV_ADMIN_PASSWORD = 'Admin@2026!';

/**
 * Validation de la configuration au démarrage (appelée par index.ts avant
 * tout effet de bord : seed, balayages, listen).
 *
 * En production (NODE_ENV=production) :
 *  - JWT_SECRET absent ou égal au secret de développement        → exit 1 ;
 *  - PORT défini mais invalide (non numérique, hors 1-65535)     → exit 1 ;
 *  - ADMIN_PASSWORD encore de développement, FRONTEND_ORIGIN « * » ou absent
 *    → simple alerte (le démarrage continue).
 *
 * En développement : aucun contrôle (comportement inchangé).
 */
export function assertSafeConfig(): void {
  if (config.nodeEnv !== 'production') return;

  const errors: string[] = [];
  const warnings: string[] = [];

  if (!process.env.JWT_SECRET || process.env.JWT_SECRET === DEV_JWT_SECRET) {
    errors.push(`JWT_SECRET doit être défini et différent de la valeur de développement (« ${DEV_JWT_SECRET} »).`);
  }
  // C5 sécurité : la clé de chiffrement des données sensibles (clés API, SMTP, K-PAY)
  // est OBLIGATOIRE en production pour éviter le stockage en clair dans SQLite.
  if (!process.env.DATA_ENCRYPTION_KEY) {
    errors.push('DATA_ENCRYPTION_KEY doit être définie en production (AES-256-GCM, clé hex 64 caractères).');
  }
  if (!process.env.ADMIN_EMAIL) {
    errors.push('ADMIN_EMAIL doit être défini en production (pas de valeur par défaut autorisée).');
  }
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === DEV_ADMIN_PASSWORD) {
    errors.push('ADMIN_PASSWORD doit être défini via variable d\'environnement en production (pas de valeur par défaut autorisée).');
  }
  if (!process.env.FRONTEND_ORIGIN || process.env.FRONTEND_ORIGIN === '*') {
    warnings.push('FRONTEND_ORIGIN est absent ou « * » — CORS ouvert à toutes les origines.');
  }
  if (!config.publicUrl) {
    warnings.push('PUBLIC_URL est absente — les paiements K-PAY seront refusés.');
  }
  if (config.allowSimulatedPurchases) {
    warnings.push('ALLOW_SIMULATED_PURCHASES=1 — tout utilisateur peut obtenir des crédits sans payer.');
  }
  if (process.env.PORT !== undefined) {
    const port = Number(process.env.PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.push(`PORT « ${process.env.PORT} » n'est pas un port valide (entier entre 1 et 65535).`);
    }
  }

  // config.ts est chargé avant logger.ts — console direct (pas de dépendance circulaire).
  for (const w of warnings) console.warn(`[config] alerte : ${w}`);
  if (errors.length > 0) {
    for (const e of errors) console.error(`[config] erreur : ${e}`);
    console.error('[config] Arrêt du démarrage : corrigez la configuration de production puis relancez.');
    process.exit(1);
  }
}
