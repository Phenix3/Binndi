import type { RejectionReason } from './types';

/** Motifs de rejet fermés (miroir backend services/acceptance.ts) — code verrouillé. */
export const REJECTION_REASONS: readonly RejectionReason[] = ['structure', 'mentions', 'destinataire', 'registre', 'pieces', 'autre'];

/** Clé i18n partagée d'un motif (section `acceptance.reasons` des locales). */
export function rejectionReasonKey(reason: RejectionReason): string {
  return `acceptance.reasons.${reason}`;
}

export function isRejectionReason(v: unknown): v is RejectionReason {
  return typeof v === 'string' && (REJECTION_REASONS as readonly string[]).includes(v);
}
