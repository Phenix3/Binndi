import { db } from '../db.js';
import type { Agent, DocumentType, Provider } from '../types.js';
import { generateText, getProvider, AiError } from './ai.js';
import { getCountry, getRegion } from '../data/countries.js';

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

function formatContext(ctx: GenerationContext): string {
  const lines: string[] = ['### Informations fournies par l’utilisateur'];
  for (const [key, value] of Object.entries(ctx.data)) {
    if (value === undefined || value === null || value === '') continue;
    const label = ctx.type.fields.find((f) => f.name === key)?.label ?? key;
    lines.push(`- ${label} : ${Array.isArray(value) ? value.join(', ') : String(value)}`);
  }
  const country = ctx.country ? getCountry(ctx.country) : undefined;
  const region = ctx.region ? getRegion(ctx.region) : undefined;
  const currency = country ? (db.prepare('SELECT * FROM currencies WHERE code = ?').get(country.currency_code) as { symbol: string; code: string } | undefined) : undefined;
  lines.push('');
  lines.push(`### Contexte géographique`);
  lines.push(
    `- Pays : ${ctx.country || '[pays non précisé]'}${country ? ` (langue : ${country.language}${currency ? `, monnaie : ${currency.symbol} (${currency.code})` : ''})` : ''}`
  );
  lines.push(`- Région : ${region ? region.name : ctx.region || '[région non précisée]'}`);
  lines.push(`- Langue du document : ${ctx.language === 'fr' ? 'Français' : 'Anglais'}`);
  return lines.join('\n');
}

function getAgent(id: number | null): Agent | null {
  if (!id) return null;
  const row = db.prepare('SELECT * FROM agents WHERE id = ?').get(id) as Agent | undefined;
  return row && row.is_active ? row : null;
}

function resolveProvider(agent: Agent): Provider | null {
  return getProvider(agent.provider_id);
}

function agentEffectiveSystem(agent: Agent): string {
  return agent.system_prompt;
}

/**
 * Pipeline d'agents :
 *  1. Écrivain (writer)  -> rédige le document
 *  2. Localisateur (localizer) -> adapte au pays / région
 *  3. Relecteur (reviewer)  -> corrige et polit le texte final
 */
export async function runAgentPipeline(ctx: GenerationContext): Promise<{ content: string; trace: { agent: string; model: string }[] }> {
  const trace: { agent: string; model: string }[] = [];

  const writer = getAgent(ctx.type.writer_agent_id);
  if (!writer) throw new AiError('Aucun agent rédacteur configuré pour ce type de document. Contactez l’administrateur.');

  const steps: { agent: Agent; instruction: string }[] = [];
  steps.push({ agent: writer, instruction: '' });

  const localizer = getAgent(ctx.type.localizer_agent_id);
  if (localizer && localizer.id !== writer.id && ctx.country) {
    steps.push({ agent: localizer, instruction: `Adapte le document ci-dessous aux conventions du pays « ${ctx.country} »${ctx.region ? ` (région : ${getRegion(ctx.region)?.name ?? ctx.region})` : ''}. Conserve intacte la mise en page, notamment les blocs d'alignement :::right / :::center.\n` });
  }

  const reviewer = getAgent(ctx.type.reviewer_agent_id);
  if (reviewer && reviewer.id !== writer.id) {
    steps.push({ agent: reviewer, instruction: 'Relis et corrige le document ci-dessous. Conserve intacte la mise en page, notamment les blocs d\u2019alignement :::right / :::center.' });
  }

  // Dédoublonnage : on retire les agents déjà utilisés
  const seen = new Set<number>();
  const pipeline = steps.filter((s) => {
    if (seen.has(s.agent.id)) return false;
    seen.add(s.agent.id);
    return true;
  });

  const renderedPrompt = renderTemplate(ctx.type.system_prompt, ctx.data);
  const userPrompt = [
    `Tu dois produire le document suivant pour l'utilisateur.\n\n`,
    `TYPE DE DOCUMENT : ${ctx.type.name}\n`,
    `CONSIGNE SPÉCIFIQUE : ${renderedPrompt}\n\n`,
    `FORMAT DU DOCUMENT (obligatoire) :\n`,
    `- Produis le document en Markdown, sans HTML et sans commentaire introductif.\n`,
    `- Pour la mise en page, utilise exclusivement les blocs d'alignement suivants :\n`,
    `    :::right\n    <lignes alignées à droite>\n    :::\n`,
    `    :::center\n    <lignes centrées>\n    :::\n`,
    `- Aligne à droite (:::right) : l'en-tête expéditeur (nom, adresse, téléphone, e-mail) et la ligne de lieu/date (« Fait à …, le … »).\n`,
    `- Centre (:::center) uniquement si le type de document l'exige (titres de documents officiels).\n`,
    `- Le corps du document reste des paragraphes normaux, sans marqueur.\n`,
    `- N'utilise jamais de balises HTML de mise en page (div, p align, style) : uniquement les blocs :::right / :::center.\n\n`,
    formatContext(ctx),
  ].join('\n');

  let content = '';
  for (let i = 0; i < pipeline.length; i++) {
    const step = pipeline[i];
    const provider = resolveProvider(step.agent);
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

export function extractTitle(content: string, fallback: string): string {
  const match = content.match(/^#{1,3}\s+(.+)$/m);
  if (match && match[1]) {
    return match[1].replace(/[*_`]/g, '').slice(0, 120);
  }
  return fallback;
}
