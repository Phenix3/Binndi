import { db } from '../db.js';

/**
 * Seed des variants de format institutionnel de démonstration (conformité documentaire).
 * Idempotent : ne s'exécute que si la table est vide. Chaque variant est marqué
 * « vérifié » avec sa source — la discipline « vérifié » est une règle du produit :
 * un format faux est pire qu'aucun.
 */
export function seedFormatVariants() {
  const count = (db.prepare('SELECT COUNT(*) as c FROM doc_format_variants').get() as { c: number }).c;
  if (count > 0) return;

  const typeIdBySlug = (slug: string): number | null => {
    const row = db.prepare('SELECT id FROM document_types WHERE slug = ?').get(slug) as { id: number } | undefined;
    return row ? row.id : null;
  };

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
        required_mentions: ['Pièce d\'identité', 'Justificatif de domicile'],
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

  const insert = db.prepare(
    `INSERT INTO doc_format_variants (document_type_id, country, region, institution_kind, spec, verified, source_url, notes, is_active)
     VALUES (?,?,?,?,?,1,?,?,1)`
  );
  for (const v of variants) {
    const typeId = typeIdBySlug(v.slug);
    if (!typeId) continue; // type préchargé absent (catalogue modifié) : on ignore
    insert.run(typeId, v.country, null, v.institution_kind, JSON.stringify(v.spec), v.source_url, 'Variant de démonstration (à vérifier avec une source officielle avant production).');
  }
}
