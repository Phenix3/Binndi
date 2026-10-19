import { db } from '../db.js';
import { users } from '../schema.js';
import { eq } from 'drizzle-orm';
import type { DocumentType } from '../types.js';

/**
 * Champs « personnels » réutilisables d'un document à l'autre.
 * Le nom de chaque clé correspond exactement au `name` d'un champ de document
 * afin de permettre le pré-remplissage automatique.
 */
export const PROFILE_FIELDS: { name: string; label: string }[] = [
  { name: 'nom_complet', label: 'Nom complet' },
  { name: 'email', label: 'Adresse e-mail' },
  { name: 'telephone', label: 'Téléphone' },
  { name: 'ville', label: 'Ville de résidence' },
  { name: 'adresse', label: 'Adresse complète' },
  { name: 'quartier', label: 'Quartier' },
  { name: 'date_naissance', label: 'Date de naissance' },
  { name: 'lieu_naissance', label: 'Lieu de naissance' },
  { name: 'profession', label: 'Profession' },
  { name: 'employeur', label: 'Employeur actuel' },
  { name: 'service', label: 'Service / département' },
  { name: 'matricule', label: 'Matricule' },
  { name: 'diplome', label: 'Diplôme / niveau d’études' },
  { name: 'situation_familiale', label: 'Situation familiale' },
  { name: 'nombre_enfants', label: 'Nombre d’enfants à charge' },
  { name: 'disponibilite', label: 'Disponibilité' },
];

export const PROFILE_KEYS = new Set(PROFILE_FIELDS.map((f) => f.name));

export async function getUserProfile(userId: number): Promise<Record<string, string>> {
  const row = await db.select({ profile: users.profile }).from(users).where(eq(users.id, userId)).limit(1);
  if (!row[0]) return {};
  try {
    const raw = row[0].profile ?? {};
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (parsed && typeof parsed === 'object') return parsed as Record<string, string>;
  } catch {
    /* ignore */
  }
  return {};
}

export async function saveUserProfile(userId: number, data: Record<string, unknown>): Promise<Record<string, string>> {
  const current = await getUserProfile(userId);
  for (const [key, value] of Object.entries(data)) {
    if (!PROFILE_KEYS.has(key)) continue;
    const v = String(value ?? '').trim();
    if (v) current[key] = v;
    else delete current[key];
  }
  await db.update(users).set({ profile: current }).where(eq(users.id, userId));
  return current;
}

/** Enregistre automatiquement les champs personnels remplis dans un document. */
export async function mergeProfileFromDocument(userId: number, docType: DocumentType, data: Record<string, unknown>): Promise<Record<string, string>> {
  const current = await getUserProfile(userId);
  let changed = false;
  for (const field of docType.fields) {
    if (!PROFILE_KEYS.has(field.name)) continue;
    const raw = data[field.name];
    if (raw === undefined || raw === null) continue;
    const v = String(raw).trim();
    if (!v) continue;
    if (current[field.name] !== v) {
      current[field.name] = v;
      changed = true;
    }
  }
  if (changed) await db.update(users).set({ profile: current }).where(eq(users.id, userId));
  return current;
}
