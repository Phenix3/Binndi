/** Migrations + seed sur la base désignée par DATABASE_URL (utilisé par runSuites.mjs). */
import { runMigrations, closePool } from '../../src/db.js';
import { seed } from '../../src/data/seed.js';

await runMigrations();
await seed();
await closePool();
