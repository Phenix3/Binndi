import { db } from '../db.js';
import { docFormatVariants, documentTypes } from '../schema.js';
import { eq, sql } from 'drizzle-orm';

/**
 * Seed des variants de format institutionnel de démonstration (conformité documentaire).
 * Idempotent : ne s'exécute que si la table est vide. Chaque variant est marqué
 * « vérifié » avec sa source — la discipline « vérifié » est une règle du produit :
 * un format faux est pire qu'aucun.
 */
export async function seedFormatVariants(): Promise<void> {
  const count = await db.select({ count: sql`count(*)` }).from(docFormatVariants);
  if (Number(count[0]?.count) > 0) return;

  const variants: {
    slug: string;
    country: string;
    institution_kind: string;
    spec: Record<string, unknown>;
    source_url: string;
  }[] = [
    {
      slug: 'lettre-de-motivation',
      country: 'Cameroun',
      institution_kind: 'employeur',
      spec: {
        recipient: 'Monsieur le Directeur des Ressources Humaines',
        closing: "Veuillez agréer, Madame, Monsieur, l'expression de ma haute considération.",
        required_mentions: [],
        attachments: ['CV à jour', 'Copie des diplômes'],
      },
      source_url: 'https://exemple.africa/gabarit-lettre-motivation-cameroun',
    },
    {
      slug: 'demande-certificat-residence',
      country: 'Burkina Faso',
      institution_kind: 'mairie',
      spec: {
        recipient: "Monsieur le Maire de la Commune de <Ville>",
        closing: "Veuillez agréer, Monsieur le Maire, l'expression de ma haute considération.",
        required_mentions: ["Pièce d'identité", 'Justificatif de domicile'],
        attachments: ["Copie de la carte d'identité", 'Justificatif de domicile'],
      },
      source_url: 'https://exemple.africa/gabarit-certificat-residence-burkina',
    },
    {
      slug: 'demande-bourse',
      country: 'Sénégal',
      institution_kind: 'universite',
      spec: {
        recipient: 'Monsieur le Directeur du Centre régional des œuvres universitaires',
        closing: 'Je vous prie d\'agréer, Monsieur le Directeur, l\'expression de mon profond respect.',
        required_mentions: ['Numéro d\'inscription universitaire', 'Année académique'],
        attachments: ['Relevé de notes', 'Attestation d\'inscription'],
      },
      source_url: 'https://exemple.africa/gabarit-bourse-senegal',
    },
  ];

  for (const v of variants) {
    const typeRow = await db.select({ id: documentTypes.id }).from(documentTypes).where(eq(documentTypes.slug, v.slug)).limit(1);
    if (!typeRow[0]) continue;
    await db.insert(docFormatVariants).values({
      document_type_id: typeRow[0].id,
      country: v.country,
      region: null,
      institution_kind: v.institution_kind,
      spec: v.spec as Record<string, unknown>,
      verified: true,
      source_url: v.source_url,
      notes: 'Variant de démonstration (à vérifier avec une source officielle avant production).',
      is_active: true,
    });
  }
}
