import { db } from '../db.js';
import { users, transactions } from '../schema.js';
import { and, desc, eq, gte, sql } from 'drizzle-orm';

export async function getBalance(userId: number): Promise<number> {
  const row = await db.select({ credits: users.credits }).from(users).where(eq(users.id, userId)).limit(1);
  return row[0]?.credits ?? 0;
}

export async function creditUser(userId: number, amount: number, type: 'purchase' | 'bonus' | 'refund', description: string, reference?: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(users).set({ credits: sql`${users.credits} + ${amount}` }).where(eq(users.id, userId));
    await tx.insert(transactions).values({
      user_id: userId,
      amount,
      type,
      description,
      reference: reference ?? null,
    });
  });
}

export async function debitUser(userId: number, amount: number, description: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(users).set({ credits: sql`${users.credits} - ${amount}` }).where(eq(users.id, userId));
    await tx.insert(transactions).values({
      user_id: userId,
      amount: -amount,
      type: 'charge',
      description,
    });
  });
}

export async function refundUser(userId: number, amount: number, description: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(users).set({ credits: sql`${users.credits} + ${amount}` }).where(eq(users.id, userId));
    await tx.insert(transactions).values({
      user_id: userId,
      amount,
      type: 'refund',
      description,
    });
  });
}

export async function hasSufficientCredits(userId: number, amount: number): Promise<boolean> {
  const balance = await getBalance(userId);
  return balance >= amount;
}

/**
 * Débit atomique : le contrôle du solde et le débit forment un seul UPDATE conditionnel.
 * Un SELECT puis UPDATE ne suffit pas en READ COMMITTED (lecture non verrouillée) :
 * deux appels concurrents liraient le même solde. Ici PostgreSQL réévalue
 * `credits >= amount` sur la ligne verrouillée, donc un seul débit passe.
 * Retourne true si le débit a réussi, false si solde insuffisant (aucun effet de bord).
 */
export async function debitUserAtomic(userId: number, amount: number, description: string): Promise<boolean> {
  let success = false;
  await db.transaction(async (tx) => {
    const debited = await tx.update(users)
      .set({ credits: sql`${users.credits} - ${amount}` })
      .where(and(eq(users.id, userId), gte(users.credits, amount)))
      .returning({ id: users.id });
    if (debited.length === 0) return; // solde insuffisant ou utilisateur inconnu : rien n'a été écrit
    await tx.insert(transactions).values({
      user_id: userId,
      amount: -amount,
      type: 'charge',
      description,
    });
    success = true;
  });
  return success;
}

export async function listTransactions(userId: number, limit = 50): Promise<unknown[]> {
  const rows = await db.select().from(transactions).where(eq(transactions.user_id, userId)).orderBy(desc(transactions.id)).limit(limit);
  return rows;
}
