import { db } from '../db.js';
import { COUNTRIES, REGIONS } from './countries.js';
import { DEFAULT_TEMPLATE_CONFIG, normalizeTemplateConfig, PRESET_ORDERS } from '../services/templateConfig.js';
import type { FieldConfig, TemplateConfig } from '../types.js';

interface SeedDocType {
  name: string;
  slug: string;
  description: string;
  category: string;
  icon: string;
  fields: FieldConfig[];
  system_prompt: string;
  output_format: 'markdown' | 'plain';
  template?: 'letter' | 'generic';
  // Mise en page propre au type : police, ordre des blocs et marges du gabarit.
  template_config: TemplateConfig;
  writer_slug: string | null;
  reviewer_slug: string | null;
}

const f = (field: FieldConfig) => field;

const DOC_TYPES: SeedDocType[] = [
  {
    name: 'Lettre de motivation',
    slug: 'lettre-de-motivation',
    description: 'Une lettre de motivation percutante et adaptée au poste, à l’entreprise et au pays ciblé.',
    category: 'Carrière',
    icon: '✉️',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true, placeholder: 'Ex. Aminata Diallo' }),
      f({ name: 'email', label: 'Adresse e-mail', type: 'text', required: true, placeholder: 'Ex. amina.diallo@gmail.com' }),
      f({ name: 'telephone', label: 'Téléphone', type: 'text', required: true, placeholder: 'Ex. +237 6 00 00 00 00' }),
      f({ name: 'ville', label: 'Ville de résidence', type: 'text', required: true, placeholder: 'Ex. Douala' }),
      f({ name: 'poste', label: 'Poste visé', type: 'text', required: true, placeholder: 'Ex. Chargé de communication' }),
      f({ name: 'entreprise', label: 'Entreprise / organisation', type: 'text', required: true, placeholder: 'Ex. TotalEnergies Cameroun' }),
      f({ name: 'lieu_entreprise', label: 'Ville de l’entreprise', type: 'text', required: true, placeholder: 'Ex. Yaoundé' }),
      f({ name: 'diplome', label: 'Diplôme / niveau d’études', type: 'text', required: false, placeholder: 'Ex. Master en gestion de projet' }),
      f({ name: 'annees_experience', label: 'Années d’expérience', type: 'number', required: false, placeholder: 'Ex. 5' }),
      f({ name: 'competences', label: 'Compétences clés', type: 'textarea', required: false, help: 'Séparez les compétences par des virgules', placeholder: 'Ex. Gestion de projet, communication digitale, anglais courant' }),
      f({ name: 'realisation', label: 'Réalisation marquante', type: 'textarea', required: false, help: 'Un fait concret à mettre en avant', placeholder: 'Ex. Pilotage d’un budget de 50 M FCFA...' }),
      f({ name: 'pourquoi_entreprise', label: 'Pourquoi cette entreprise ?', type: 'textarea', required: false, placeholder: 'Ex. Son impact dans l’énergie durable en Afrique centrale...' }),
      f({ name: 'disponibilite', label: 'Disponibilité', type: 'text', required: false, placeholder: 'Ex. Immédiate, ou dans 1 mois' }),
    ],
    system_prompt: `Rédige une lettre de motivation professionnelle complète. Mets en valeur le parcours, les compétences et la motivation du candidat avec des arguments concrets issus des informations fournies. Le ton doit être enthousiaste mais professionnel.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'sans', size: 11, line_height: 1.5 },
      block_order: PRESET_ORDERS.date_top,
      margins_mm: { top: 22, bottom: 22, left: 20, right: 20 },
    },
    writer_slug: 'redacteur-administratif',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Demande d’emploi (candidature spontanée)',
    slug: 'demande-emploi',
    description: 'Une candidature spontanée pour proposer vos services à une organisation de votre choix.',
    category: 'Carrière',
    icon: '💼',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true, placeholder: 'Ex. Jean-Pierre Mbala' }),
      f({ name: 'email', label: 'Adresse e-mail', type: 'text', required: true }),
      f({ name: 'telephone', label: 'Téléphone', type: 'text', required: true }),
      f({ name: 'ville', label: 'Ville de résidence', type: 'text', required: true }),
      f({ name: 'entreprise', label: 'Organisation ciblée', type: 'text', required: true }),
      f({ name: 'lieu_entreprise', label: 'Ville de l’organisation', type: 'text', required: true }),
      f({ name: 'domaine', label: 'Domaine / fonction recherchée', type: 'text', required: true, placeholder: 'Ex. Finances, RH, logistique' }),
      f({ name: 'diplome', label: 'Diplôme', type: 'text', required: false }),
      f({ name: 'experience', label: 'Expérience professionnelle', type: 'textarea', required: false, placeholder: 'Décrivez vos expériences en quelques lignes' }),
      f({ name: 'atouts', label: 'Atouts / qualités', type: 'textarea', required: false }),
      f({ name: 'disponibilite', label: 'Disponibilité', type: 'text', required: false }),
    ],
    system_prompt: `Rédige une lettre de candidature spontanée formelle. Présente le candidat, son profil et la valeur ajoutée qu'il pourrait apporter à l'organisation, sans référence à une offre précise. Termine par une demande de rendez-vous ou d'entretien.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'sans', size: 11, line_height: 1.5 },
      block_order: PRESET_ORDERS.date_top,
      margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
    },
    writer_slug: 'redacteur-administratif',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Demande de congé',
    slug: 'demande-conge',
    description: 'Une demande de congé formelle (annuel, exceptionnel, de convenance personnelle).',
    category: 'Travail',
    icon: '🌴',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true }),
      f({ name: 'poste', label: 'Poste occupé', type: 'text', required: true }),
      f({ name: 'matricule', label: 'Matricule (si disponible)', type: 'text', required: false }),
      f({ name: 'service', label: 'Service / département', type: 'text', required: true }),
      f({ name: 'employeur', label: 'Employeur / société', type: 'text', required: true }),
      f({ name: 'nom_superieur', label: 'Nom du supérieur hiérarchique', type: 'text', required: true }),
      f({ name: 'type_conge', label: 'Type de congé', type: 'select', required: true, options: [
        { label: 'Congé annuel', value: 'annuel' },
        { label: 'Congé exceptionnel', value: 'exceptionnel' },
        { label: 'Congé de convenance personnelle', value: 'convenance' },
        { label: 'Congé de maternité', value: 'maternite' },
        { label: 'Congé de paternité', value: 'paternite' },
      ] }),
      f({ name: 'date_debut', label: 'Date de début', type: 'date', required: true }),
      f({ name: 'date_fin', label: 'Date de fin', type: 'date', required: true }),
      f({ name: 'motif', label: 'Motif (si requis)', type: 'textarea', required: false }),
    ],
    system_prompt: `Rédige une demande de congé formelle et respectueuse. Indique le type de congé, la période exacte, le nombre de jours, et propose une solution pour la continuité du service. Reste courtois et professionnel.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'serif', size: 12, line_height: 1.6 },
      block_order: PRESET_ORDERS.date_bottom,
      margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
    },
    writer_slug: 'redacteur-administratif',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Demande de bourse d’études',
    slug: 'demande-bourse',
    description: 'Une demande de bourse d’études supérieures adressée à un organisme ou une fondation.',
    category: 'Éducation',
    icon: '🎓',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true }),
      f({ name: 'email', label: 'Adresse e-mail', type: 'text', required: true }),
      f({ name: 'telephone', label: 'Téléphone', type: 'text', required: true }),
      f({ name: 'ville', label: 'Ville de résidence', type: 'text', required: true }),
      f({ name: 'organisme', label: 'Organisme / fondation destinataire', type: 'text', required: true, placeholder: 'Ex. Agence universitaire de la Francophonie' }),
      f({ name: 'formation', label: 'Formation / programme visé', type: 'text', required: true }),
      f({ name: 'universite', label: 'Université ou pays d’études', type: 'text', required: true }),
      f({ name: 'niveau', label: 'Niveau actuel', type: 'select', required: true, options: [
        { label: 'Licence', value: 'licence' },
        { label: 'Master', value: 'master' },
        { label: 'Doctorat', value: 'doctorat' },
        { label: 'Formation professionnelle', value: 'professionnel' },
      ] }),
      f({ name: 'moyenne', label: 'Moyenne / mention', type: 'text', required: false }),
      f({ name: 'situation_financiere', label: 'Situation financière', type: 'textarea', required: false, help: 'Décrivez brièvement votre situation, sans inventer de chiffres' }),
      f({ name: 'objectifs', label: 'Objectifs après les études', type: 'textarea', required: false }),
    ],
    system_prompt: `Rédige une demande de bourse d'études complète et convaincante. Présente le parcours académique, la motivation, le projet d'études et l'impact escompté pour la communauté et le pays. Reste sobre et factuel.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'serif', size: 12, line_height: 1.7 },
      block_order: PRESET_ORDERS.date_bottom,
      margins_mm: { top: 25, bottom: 25, left: 25, right: 25 },
    },
    writer_slug: 'redacteur-administratif',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Demande d’attestation de travail',
    slug: 'demande-attestation',
    description: 'Une demande d’attestation de travail ou de service fait auprès de votre employeur.',
    category: 'Travail',
    icon: '📜',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true }),
      f({ name: 'poste', label: 'Poste occupé', type: 'text', required: true }),
      f({ name: 'matricule', label: 'Matricule', type: 'text', required: false }),
      f({ name: 'service', label: 'Service / département', type: 'text', required: true }),
      f({ name: 'employeur', label: 'Employeur', type: 'text', required: true }),
      f({ name: 'nom_superieur', label: 'Nom du supérieur', type: 'text', required: true }),
      f({ name: 'periode_debut', label: 'Début de période', type: 'text', required: true, placeholder: 'Ex. Mars 2021' }),
      f({ name: 'periode_fin', label: 'Fin de période', type: 'text', required: true, placeholder: 'Ex. Février 2026' }),
      f({ name: 'usage_attestation', label: 'Objet de l’attestation', type: 'select', required: true, options: [
        { label: 'Banque / prêt', value: 'banque' },
        { label: 'Visa / immigration', value: 'visa' },
        { label: 'Logement', value: 'logement' },
        { label: 'Dossier universitaire', value: 'universite' },
        { label: 'Autre', value: 'autre' },
      ] }),
    ],
    system_prompt: `Rédige une demande formelle d'attestation de travail (ou de service fait). Précise la période couverte, l'usage souhaité de l'attestation et propose des modalités de remise. Ton respectueux et administratif.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'serif', size: 12, line_height: 1.5 },
      block_order: PRESET_ORDERS.date_top,
      margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
    },
    writer_slug: 'redacteur-administratif',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Lettre de démission',
    slug: 'lettre-demission',
    description: 'Une lettre de démission professionnelle et courtoise, en tenant compte du préavis.',
    category: 'Travail',
    icon: '🚪',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true }),
      f({ name: 'poste', label: 'Poste occupé', type: 'text', required: true }),
      f({ name: 'service', label: 'Service / département', type: 'text', required: true }),
      f({ name: 'employeur', label: 'Employeur', type: 'text', required: true }),
      f({ name: 'nom_superieur', label: 'Nom du supérieur hiérarchique', type: 'text', required: true }),
      f({ name: 'date_depart', label: 'Date de départ effective', type: 'date', required: true }),
      f({ name: 'motif', label: 'Motif de la démission', type: 'select', required: true, options: [
        { label: 'Opportunité professionnelle', value: 'opportunite' },
        { label: 'Raisons personnelles', value: 'personnel' },
        { label: 'Reprise d’études', value: 'etudes' },
        { label: 'Création d’entreprise', value: 'entreprise' },
        { label: 'Autre', value: 'autre' },
      ] }),
      f({ name: 'details_motif', label: 'Précisions (optionnel)', type: 'textarea', required: false }),
      f({ name: 'proposition_transfert', label: 'Proposition de passation', type: 'textarea', required: false, help: 'Ex. je m’engage à former mon remplaçant pendant le préavis' }),
    ],
    system_prompt: `Rédige une lettre de démission claire, courtoise et professionnelle. Mentionne la date de départ et l'engagement à respecter le préavis et faciliter la passation. Ne critique pas l'employeur.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'serif', size: 12, line_height: 1.6 },
      block_order: PRESET_ORDERS.date_top,
      margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
    },
    writer_slug: 'redacteur-juridique',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Demande de logement',
    slug: 'demande-logement',
    description: 'Une demande de logement social ou de mutation adressée à une société immobilière ou une commune.',
    category: 'Administratif',
    icon: '🏠',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true }),
      f({ name: 'email', label: 'Adresse e-mail', type: 'text', required: true }),
      f({ name: 'telephone', label: 'Téléphone', type: 'text', required: true }),
      f({ name: 'situation_familiale', label: 'Situation familiale', type: 'select', required: true, options: [
        { label: 'Célibataire', value: 'celibataire' },
        { label: 'Marié(e) sans enfant', value: 'marie_sans_enfant' },
        { label: 'Marié(e) avec enfants', value: 'marie_enfants' },
        { label: 'Parent seul', value: 'parent_seul' },
      ] }),
      f({ name: 'nombre_enfants', label: 'Nombre d’enfants à charge', type: 'number', required: false }),
      f({ name: 'revenu_mensuel', label: 'Revenu mensuel', type: 'text', required: false, placeholder: 'Ex. 250 000 FCFA' }),
      f({ name: 'organisme', label: 'Organisme destinataire', type: 'text', required: true, placeholder: 'Ex. Société immobilière du Cameroun (SIC)' }),
      f({ name: 'type_logement', label: 'Type de logement souhaité', type: 'select', required: true, options: [
        { label: 'Studio', value: 'studio' },
        { label: 'T2', value: 't2' },
        { label: 'T3', value: 't3' },
        { label: 'T4 et plus', value: 't4' },
      ] }),
      f({ name: 'quartier', label: 'Quartier / zone souhaité(e)', type: 'text', required: false }),
      f({ name: 'motif', label: 'Motif de la demande', type: 'textarea', required: false }),
    ],
    system_prompt: `Rédige une demande de logement formelle. Présente la situation familiale et financière, le type de logement souhaité et la zone souhaitée. Reste humble, précis et administratif.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'serif', size: 12, line_height: 1.6 },
      block_order: PRESET_ORDERS.date_bottom,
      margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
    },
    writer_slug: 'redacteur-administratif',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Lettre de réclamation',
    slug: 'lettre-reclamation',
    description: 'Une lettre de réclamation ou de plainte formelle auprès d’une administration ou d’une entreprise.',
    category: 'Administratif',
    icon: '⚖️',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true }),
      f({ name: 'email', label: 'Adresse e-mail', type: 'text', required: true }),
      f({ name: 'telephone', label: 'Téléphone', type: 'text', required: true }),
      f({ name: 'ville', label: 'Ville de résidence', type: 'text', required: true }),
      f({ name: 'destinataire', label: 'Destinataire (entreprise / administration)', type: 'text', required: true }),
      f({ name: 'reference', label: 'Référence du dossier / contrat / facture', type: 'text', required: false }),
      f({ name: 'objet_faits', label: 'Objet de la réclamation', type: 'textarea', required: true, help: 'Décrivez les faits précisément et objectivement' }),
      f({ name: 'demande', label: 'Réparation demandée', type: 'textarea', required: true, help: 'Ex. remboursement, remplacement, correction du dossier' }),
      f({ name: 'delai', label: 'Délai souhaité pour une réponse', type: 'text', required: false, placeholder: 'Ex. sous 15 jours' }),
    ],
    system_prompt: `Rédige une lettre de réclamation formelle, ferme et courtoise. Expose les faits de manière objective et chronologique, formule la demande de réparation clairement et fixe un délai raisonnable de réponse. Mentionne la référence si fournie.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'serif', size: 12, line_height: 1.5 },
      block_order: PRESET_ORDERS.date_top,
      margins_mm: { top: 20, bottom: 20, left: 20, right: 20 },
    },
    writer_slug: 'redacteur-juridique',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Demande de certificat de résidence',
    slug: 'demande-certificat-residence',
    description: 'Une demande de certificat de résidence ou de légalisation auprès de la mairie ou du commissariat.',
    category: 'Administratif',
    icon: '🪪',
    fields: [
      f({ name: 'nom_complet', label: 'Nom complet', type: 'text', required: true }),
      f({ name: 'date_naissance', label: 'Date de naissance', type: 'date', required: true }),
      f({ name: 'lieu_naissance', label: 'Lieu de naissance', type: 'text', required: true }),
      f({ name: 'profession', label: 'Profession', type: 'text', required: true }),
      f({ name: 'adresse', label: 'Adresse complète', type: 'text', required: true }),
      f({ name: 'quartier', label: 'Quartier', type: 'text', required: true }),
      f({ name: 'autorite', label: 'Autorité destinataire', type: 'select', required: true, options: [
        { label: 'Mairie', value: 'mairie' },
        { label: 'Commissariat de police', value: 'commissariat' },
        { label: 'Préfecture', value: 'prefecture' },
        { label: 'Sous-préfecture', value: 'sous_prefecture' },
      ] }),
      f({ name: 'objet', label: 'Objet du certificat', type: 'textarea', required: false, help: 'Ex. inscription universitaire, demande de passeport' }),
    ],
    system_prompt: `Rédige une demande de certificat de résidence formelle. Fournis les informations d'état civil et d'adresse, précise l'usage du certificat. Ton respectueux et administratif.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'serif', size: 12, line_height: 1.5 },
      block_order: PRESET_ORDERS.date_top,
      margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
    },
    writer_slug: 'redacteur-administratif',
    reviewer_slug: 'correcteur-formel',
  },
  {
    name: 'Lettre de recommandation',
    slug: 'lettre-recommandation',
    description: 'Une lettre de recommandation pour un collaborateur, étudiant ou partenaire.',
    category: 'Carrière',
    icon: '⭐',
    fields: [
      f({ name: 'recommendateur', label: 'Nom du recommandateur', type: 'text', required: true }),
      f({ name: 'fonction_recommendateur', label: 'Fonction du recommandateur', type: 'text', required: true }),
      f({ name: 'organisme_recommendateur', label: 'Organisme du recommandateur', type: 'text', required: true }),
      f({ name: 'recommande', label: 'Nom de la personne recommandée', type: 'text', required: true }),
      f({ name: 'relation', label: 'Relation avec la personne', type: 'text', required: true, placeholder: 'Ex. ancien responsable, enseignant' }),
      f({ name: 'duree_relation', label: 'Durée de la relation', type: 'text', required: false, placeholder: 'Ex. 3 ans' }),
      f({ name: 'qualites', label: 'Qualités à mettre en avant', type: 'textarea', required: true }),
      f({ name: 'realisations', label: 'Réalisations notables', type: 'textarea', required: false }),
      f({ name: 'destinataire', label: 'Destinataire', type: 'text', required: false, placeholder: 'Ex. Comité de sélection Master 2' }),
    ],
    system_prompt: `Rédige une lettre de recommandation chaleureuse, crédible et structurée. Présente la nature de la relation, les qualités et réalisations concrètes de la personne recommandée, et conclue par une recommandation claire. Reste mesuré et authentique.`,
    output_format: 'markdown',
    template_config: {
      font: { family: 'serif', size: 12, line_height: 1.7 },
      block_order: PRESET_ORDERS.date_top,
      margins_mm: { top: 25, bottom: 25, left: 22, right: 22 },
    },
    writer_slug: 'redacteur-administratif',
    reviewer_slug: 'correcteur-formel',
  },
];

export function seedDocumentTypes() {
  backfillDocumentTypeTemplateConfigs();

  const count = (db.prepare('SELECT COUNT(*) as c FROM document_types').get() as { c: number }).c;
  if (count > 0) return;

  const writerBySlug = new Map(
    (db.prepare('SELECT id, slug FROM agents').all() as { id: number; slug: string }[]).map((a) => [a.slug, a.id])
  );

  const stmt = db.prepare(
    `INSERT INTO document_types (name, slug, description, category, icon, regions, countries, credits_cost, fields, system_prompt, output_format, template, template_config, language, writer_agent_id, reviewer_agent_id, localizer_agent_id, is_active)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`
  );

  const allRegions = JSON.stringify(REGIONS_NAMES());
  const allCountries = JSON.stringify(COUNTRIES_NAMES());

  for (const dt of DOC_TYPES) {
    stmt.run(
      dt.name,
      dt.slug,
      dt.description,
      dt.category,
      dt.icon,
      allRegions,
      allCountries,
      3,
      JSON.stringify(dt.fields),
      dt.system_prompt,
      dt.output_format,
      dt.template ?? 'letter',
      JSON.stringify(normalizeTemplateConfig(dt.template_config, dt.template ?? 'letter')),
      'fr',
      dt.writer_slug ? (writerBySlug.get(dt.writer_slug) ?? null) : null,
      dt.reviewer_slug ? (writerBySlug.get(dt.reviewer_slug) ?? null) : null,
      writerBySlug.get('adaptateur-regional') ?? null
    );
  }
}

/**
 * Applique les préréglages de mise en page (template_config) aux types de documents
 * déjà présents en base dont le slug correspond à un type préchargé.
 *
 * Seules les lignes encore au gabarit par défaut (config « {} » non personnalisée) sont
 * mises à jour, afin de ne pas écraser les réglages effectués via l'espace administrateur.
 */
export function backfillDocumentTypeTemplateConfigs() {
  const rows = db.prepare('SELECT id, slug, template, template_config FROM document_types').all() as {
    id: number;
    slug: string;
    template: string;
    template_config: string;
  }[];
  const presets = new Map(DOC_TYPES.map((dt) => [dt.slug, dt.template_config]));
  const defaults = new Map(
    (Object.keys(DEFAULT_TEMPLATE_CONFIG) as string[]).map((template) => [
      template,
      JSON.stringify(normalizeTemplateConfig({}, template)),
    ])
  );
  const update = db.prepare('UPDATE document_types SET template_config = ? WHERE id = ?');
  for (const row of rows) {
    const preset = presets.get(row.slug);
    if (!preset) continue;
    const template = row.template ?? 'letter';
    const stored = JSON.stringify(normalizeTemplateConfig(JSON.parse(row.template_config || '{}'), template));
    if (stored === defaults.get(template)) {
      update.run(JSON.stringify(normalizeTemplateConfig(preset, template)), row.id);
    }
  }
}

function REGIONS_NAMES() {
  return REGIONS.map((r) => r.code);
}

function COUNTRIES_NAMES() {
  return COUNTRIES.map((c) => c.name);
}
