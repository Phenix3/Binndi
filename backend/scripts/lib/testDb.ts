/**
 * Accès SQL direct pour les suites verify*.ts : préparer des fixtures et contrôler
 * l'état de la base sans passer par le code testé.
 *
 * Paramètres notés `?`, convertis en `$1, $2…` pour PostgreSQL. `run()` retourne
 * l'id inséré dans `lastInsertRowid` lorsque la table en possède un.
 */
import { Pool, types } from 'pg';
import { config } from '../../src/config.js';

// COUNT(*) et SUM(int) reviennent en bigint, que pg rend en chaîne par défaut.
types.setTypeParser(types.builtins.INT8, Number);

const pool = new Pool({ connectionString: config.databaseUrl, max: 4, allowExitOnIdle: true, options: '-c timezone=UTC' });

function toPgPlaceholders(text: string): string {
  let n = 0;
  return text.replace(/'(?:[^']|'')*'|\?/g, (m) => (m === '?' ? `$${++n}` : m));
}

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export const db = {
  prepare(text: string) {
    const sql = toPgPlaceholders(text);
    return {
      async get(...params: unknown[]): Promise<unknown> {
        return (await pool.query(sql, params)).rows[0];
      },
      async all(...params: unknown[]): Promise<unknown[]> {
        return (await pool.query(sql, params)).rows;
      },
      async run(...params: unknown[]): Promise<RunResult> {
        const isInsert = /^\s*INSERT\b/i.test(sql) && !/\bRETURNING\b/i.test(sql);
        const result = await pool.query(isInsert ? `${sql} RETURNING *` : sql, params);
        return { changes: result.rowCount ?? 0, lastInsertRowid: Number(result.rows[0]?.id ?? 0) };
      },
    };
  },
};
