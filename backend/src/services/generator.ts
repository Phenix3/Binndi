import { db } from '../db.js';
import type { Agent, DocumentType, Provider } from '../types.js';
import { generateText, getProvider, AiError } from './ai.js';
import { getCountry, getRegion } from '../data/countries.js';
import { parseSections, sectionLines } from './sections.js';
import { currencies, agents } from '../schema.js';
import { eq } from 'drizzle-orm';

export interface GenerationContext {
  type: DocumentType;
  data: Record<string, unknown>;
  country: string | null;
  region: string | null;
  language: string;
}

function renderTemplate(template: string, data: Record<string, unknown>): string {
  return template.replace(/\{\{([\w.]+)\}\}/g, (match, key: string) => {
    const value = data[key];
    if (value === undefined || value === null || value === '') return '[information à compléter]';
    return String(value);
  });
}

async function formatContext(ctx: GenerationContext): Promise<string> {
  const lines: string[] = ['### Informations fournies par l’utilisateur'];
  for (const [key, value] of Object.entries(ctx.data)) {
    if (value === undefined || value === null || value === '') continue;
    const label = ctx.type.fields.find((f) => f.name === key)?.label ?? key;
    lines.push(`- ${label} : ${Array.isArray(value) ? value.join(', ') : String(value)}`);
  }
  const country = ctx.country ? getCountry(ctx.country) : undefined;
  const region = ctx.region ? getRegion(ctx.region) : undefined;
  let currencySymbol = '';
  let currencyCode = '';
  if (country) {
    const currencyRow = await db.select().from(currencies).where(eq(currencies.code, country.currency_code)).limit(1);
    if (currencyRow[0]) {
      currencySymbol = currencyRow[0].symbol;
      currencyCode = currencyRow[0].code;
    }
  }
  lines.push('');
  lines.push('### Contexte géographique');
  let countryStr = ctx.country || '[pays non précisé]';
  if (country) {
    countryStr += ` (langue : ${country.language}`;
    if (currencySymbol) countryStr += `, monnaie : ${currencySymbol} (${currencyCode})`;
    countryStr += ')';
  }
  lines.push(`- Pays : ${countryStr}`);
  lines.push(`- Région : ${region ? region.name : ctx.region || '[région non précisée]'}`);
  lines.push(`- Langue du document : ${ctx.language === 'fr' ? 'Français' : 'Anglais'}`);
  return lines.join('\n');
}

export async function getAgent(id: number | null): Promise<Agent | null> {
  if (!id) return null;
  const row = await db.select().from(agents).where(eq(agents.id, id)).limit(1);
  const r = row[0];
  return r && r.is_active ? (r as unknown as Agent) : null;
}

function resolveProvider(agent: Agent): Provider | null {
  return null; // résolu dans runAgentPipeline via getProvider
}

function agentEffectiveSystem(agent: Agent): string {
  return agent.system_prompt;
}

/** Instructions de format selon le gabarit du type de document. */
function formatInstructions(template: string): string {
  if (template !== 'letter') {
    return [
      `FORMAT DU DOCUMENT :`,
      `- Produis le document en Markdown simple (paragraphes, titres si nécessaire), sans HTML.`,
      `- N'utilise ni section ::nom, ni marqueur d'alignement, ni commentaire introductif.`,
    ].join('\n');
  }
  return [
    `STRUCTURE DU DOCUMENT (obligatoire, gabarit lettre) :`,
    `- Produis le document en Markdown avec les sections ci-dessous, chacune ouverte par ::nom sur sa propre ligne et fermée par :: sur sa propre ligne :`,
    `::sender`,
    `Nom complet, adresse, ville et pays, téléphone, e-mail — une ligne par élément`,
    `::`,
    `::recipient`,
    `Destinataire : « À l'attention de … », société/organisation, ville et pays — une ligne par élément`,
    `::`,
    `::date`,
    `« Fait à <ville>, le <date> » (ou [Lieu, date] si la date est inconnue)`,
    `::`,
    `::subject`,
    `« Objet : … »`,
    `::`,
    `::body`,
    `Le corps du document, en paragraphes courts et bien rédigés (aucun titre dans le corps)`,
    `::`,
    `::closing`,
    `Formule de politesse adaptée au pays et à la région`,
    `::`,
    `::signature`,
    `Prénom NOM (et fonction si pertinent)`,
    `::`,
    `- Toutes les sections doivent être présentes, même courtes.`,
    `- Ne mets AUCUN texte en dehors des sections.`,
    `- L'ordre des sections importe peu : elles seront repositionnées automatiquement selon le gabarit.`,
    `- N'utilise pas de balises HTML ni les anciens marqueurs d'alignement (:::right, :::center).`,
  ].join('\n');
}

/**
 * Pipeline d'agents :
 *  1. Écrivain (writer)  -> rédige le document
 *  2. Localisateur (localizer) -> adapte au pays / région
 *  3. Relecteur (reviewer)  -> corrige et polit le texte final
 */
export async function runAgentPipeline(ctx: GenerationContext): Promise<{ content: string; trace: { agent: string; model: string }[] }> {
  const trace: { agent: string; model: string }[] = [];

  const writer = await getAgent(ctx.type.writer_agent_id);
  if (!writer) throw new AiError('Aucun agent rédacteur configuré pour ce type de document. Contactez l’administrateur.');

  const steps: { agent: Agent; instruction: string }[] = [];
  steps.push({ agent: writer, instruction: '' });

  const localizer = await getAgent(ctx.type.localizer_agent_id);
  if (localizer && localizer.id !== writer.id && ctx.country) {
    steps.push({ agent: localizer, instruction: `Adapte le document ci-dessous aux conventions du pays « ${ctx.country} »${ctx.region ? ` (région : ${getRegion(ctx.region)?.name ?? ctx.region})` : ''}. Conserve intacte la structure en sections (::sender, ::recipient, ::date, ::subject, ::body, ::closing, ::signature) et la mise en page.\n` });
  }

  const reviewer = await getAgent(ctx.type.reviewer_agent_id);
  if (reviewer && reviewer.id !== writer.id) {
    steps.push({ agent: reviewer, instruction: 'Relis et corrige le document ci-dessous. Conserve intacte la structure en sections (::sender, ::recipient, ::date, ::subject, ::body, ::closing, ::signature).' });
  }

  // Dédoublonnage : on retire les agents déjà utilisés
  const seen = new Set<number>();
  const pipeline = steps.filter((s) => {
    if (seen.has(s.agent.id)) return false;
    seen.add(s.agent.id);
    return true;
  });

  const renderedPrompt = renderTemplate(ctx.type.system_prompt, ctx.data);
  const geoContext = await formatContext(ctx);
  const userPrompt = [
    `Tu dois produire le document suivant pour l'utilisateur.\n\n`,
    `TYPE DE DOCUMENT : ${ctx.type.name}\n`,
    `CONSIGNE SPÉCIFIQUE : ${renderedPrompt}\n\n`,
    formatInstructions(ctx.type.template),
    geoContext,
  ].join('\n');

  let content = '';
  for (let i = 0; i < pipeline.length; i++) {
    const step = pipeline[i];
    const provider = await getProvider(step.agent.provider_id);
    if (!provider) {
      throw new AiError(
        `L'agent « ${step.agent.name} » ne dispose d'aucun fournisseur IA actif. Configurez un fournisseur depuis l'espace administrateur.`
      );
    }
    const system = agentEffectiveSystem(step.agent);
    const isFirst = i === 0;
    const message = isFirst
      ? userPrompt
      : `${step.instruction}\n\nDOCUMENT À TRAITER :\n\n"""\n${content}\n"""`;

    content = await generateText(provider, {
      system,
      user: message,
      temperature: step.agent.temperature,
      maxTokens: step.agent.max_tokens,
      model: step.agent.model,
    });
    trace.push({ agent: step.agent.name, model: step.agent.model || provider.default_model });
  }

  return { content, trace };
}

/**
 * Construit un titre personnalisé à partir du contenu généré et des données utilisateur :
 * 1. la section ::subject (sans le préfixe « Objet : ») si présente ;
 * 2. sinon un titre Markdown (héritage) ;
 * 3. sinon le nom du type de document.
 * Le nom de la personne (nom_complet / recommandé) est ajouté quand il est disponible.
 */
export function extractTitle(content: string, fallback: string, data?: Record<string, unknown>): string {
  const sections = parseSections(content);
  const subject = sectionLines(sections, 'subject')[0]?.replace(/^Objet\s*:\s*/i, '').trim() ?? '';
  const heading = content.match(/^#{1,3}\s+(.+)$/m);
  const base = ((subject.length >= 3 ? subject : heading?.[1]) ?? fallback).replace(/[*_`]/g, '').trim().slice(0, 90) || fallback;
  const person = extractPersonName(data);
  return person ? `${base} — ${person}`.slice(0, 140) : base;
}

function extractPersonName(data?: Record<string, unknown>): string | null {
  if (!data) return null;
  const candidate = data.nom_complet ?? data.recommande ?? data.name;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim().slice(0, 60) : null;
}
