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

export function listTransactions(userId: number, limit = 50): unknown[] {
  return db
    .prepare('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?')
    .all(userId, limit);
}
