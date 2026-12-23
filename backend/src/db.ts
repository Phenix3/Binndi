import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import * as schema from './schema.js';
import { config } from './config.js';
import { logger } from './services/logger.js';

const log = logger.child({ module: 'database' });

// --- Connexion PostgreSQL ---

const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  // Un script qui a terminé rend la main tout de suite ; le serveur, lui, reste tenu par son port.
  allowExitOnIdle: true,
  // Les colonnes sont des `timestamp` sans fuseau, que Drizzle lit en UTC : now() doit l'être aussi.
  options: '-c timezone=UTC',
});

pool.on('connect', () => {
  log.debug('Nouvelle connexion PostgreSQL établie.');
});

pool.on('error', (err) => {
  log.error({ err }, 'Erreur inattendue du pool PostgreSQL.');
});

export const db = drizzle(pool, { schema });

/**
 * Exécute les migrations Drizzle en attente.
 * À appeler au démarrage de l'application.
 */
export async function runMigrations(): Promise<void> {
  log.info('Application des migrations Drizzle…');
  await migrate(db, { migrationsFolder: './drizzle' });
  log.info('Migrations appliquées.');
}

/**
 * Ferme le pool de connexions (arrêt propre).
 */
export async function closePool(): Promise<void> {
  await pool.end();
  log.info('Pool PostgreSQL fermé.');
}

export type Database = typeof db;
