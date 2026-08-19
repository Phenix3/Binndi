import { db } from '../db.js';

export function getBalance(userId: number): number {
  const row = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number } | undefined;
  return row?.credits ?? 0;
}

export function creditUser(userId: number, amount: number, type: 'purchase' | 'bonus' | 'refund', description: string, reference?: string) {
  db.transaction(() => {
    db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(amount, userId);
    db.prepare('INSERT INTO transactions (user_id, amount, type, description, reference) VALUES (?,?,?,?,?)').run(
      userId,
      amount,
      type,
      description,
      reference ?? null
    );
  })();
}

export function debitUser(userId: number, amount: number, description: string) {
  db.transaction(() => {
    db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?').run(amount, userId);
    db.prepare('INSERT INTO transactions (user_id, amount, type, description) VALUES (?,?,?,?)').run(
      userId,
      -amount,
      'charge',
      description
    );
  })();
}

export function refundUser(userId: number, amount: number, description: string) {
  db.transaction(() => {
    db.prepare('UPDATE users SET credits = credits + ? WHERE id = ?').run(amount, userId);
    db.prepare('INSERT INTO transactions (user_id, amount, type, description) VALUES (?,?,?,?)').run(
      userId,
      amount,
      'refund',
      description
    );
  })();
}

export function hasSufficientCredits(userId: number, amount: number): boolean {
  return getBalance(userId) >= amount;
}

/**
 * Débit atomique : vérifie le solde ET débite dans la même transaction SQLite.
 * Évite la race condition TOCTOU entre hasSufficientCredits() et debitUser().
 * Retourne true si le débit a réussi, false si solde insuffisant (aucun effet de bord).
 */
export function debitUserAtomic(userId: number, amount: number, description: string): boolean {
  let success = false;
  db.transaction(() => {
    const row = db.prepare('SELECT credits FROM users WHERE id = ?').get(userId) as { credits: number } | undefined;
    if (!row || row.credits < amount) return; // rollback automatique
    db.prepare('UPDATE users SET credits = credits - ? WHERE id = ?').run(amount, userId);
    db.prepare("INSERT INTO transactions (user_id, amount, type, description) VALUES (?,?, 'charge', ?)").run(
      userId,
      -amount,
      description
    );
    success = true;
  })();
  return success;
}

export function listTransactions(userId: number, limit = 50): unknown[] {
  return db
    .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, limit);
}
