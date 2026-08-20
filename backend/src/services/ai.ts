import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { db } from '../db.js';
import type { Provider } from '../types.js';
import { getSetting } from './settings.js';
import { createChildLogger } from './logger.js';

const log = createChildLogger('ai');

export class AiError extends Error {
  status = 502;
  constructor(message: string) {
    super(message);
    this.name = 'AiError';
  }
}

export function getProvider(id: number | null): Provider | null {
  const effectiveId = id ?? Number(getSetting('default_provider_id'));
  if (!effectiveId) return null;
  const row = db.prepare('SELECT * FROM providers WHERE id = ?').get(effectiveId) as Provider | undefined;
  return row && row.is_active ? row : null;
}

export function getActiveProviders(): Provider[] {
  return db.prepare('SELECT * FROM providers WHERE is_active = 1 ORDER BY id').all() as Provider[];
}

export interface GenerateOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  model?: string | null;
}

// Timeout IA (Phase 2) : 60 secondes. Un provider lent ne bloque pas un thread indéfiniment.
const AI_TIMEOUT_MS = 60_000;

export async function generateText(provider: Provider, opts: GenerateOptions): Promise<string> {
  const model = opts.model || provider.default_model;
  const temperature = opts.temperature ?? 0.7;
  const maxTokens = opts.maxTokens ?? 2048;

  if (!provider.api_key) {
    throw new AiError(
      `Le fournisseur \u00ab ${provider.name} \u00bb n\u2019a pas de cl\u00e9 API configur\u00e9e. Renseignez-la depuis l\u2019espace administrateur.`
    );
  }

  // Timeout via AbortController — le signal est pass\u00e9 aux deux SDKs.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

  try {
    if (provider.type === 'anthropic') {
      const client = new Anthropic({ apiKey: provider.api_key });
      const msg = await client.messages.create(
        {
          model,
          max_tokens: maxTokens,
          temperature,
          system: opts.system,
          messages: [{ role: 'user', content: opts.user }],
        },
        { signal: controller.signal }
      );
      return msg.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('')
        .trim();
    }

    // OpenAI-compatible (OpenAI, Azure, DeepSeek, Groq, Mistral, Ollama...)
    const client = new OpenAI({
      apiKey: provider.api_key,
      baseURL: provider.base_url || 'https://api.openai.com/v1',
    });
    const completion = await client.chat.completions.create(
      {
        model,
        temperature,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.user },
        ],
      },
      { signal: controller.signal }
    );
    const content = completion.choices[0]?.message?.content;
    if (!content) throw new AiError('L\u2019IA a renvoy\u00e9 une r\u00e9ponse vide.');
    return content.trim();
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AiError(
        `Le fournisseur IA \u00ab ${provider.name} \u00bb a d\u00e9pass\u00e9 le d\u00e9lai de ${AI_TIMEOUT_MS / 1000}s.`
      );
    }
    // H2 sécurité : ne jamais exposer le message brut du provider (il peut contenir
    // des URLs internes, des fragments de clé API, des détails d'infrastructure).
    const raw = err instanceof Error ? err.message : String(err);
    const sanitized = raw
      .replace(/https?:\/\/[^\s"']+/g, '[url]')        // URLs
      .replace(/sk-[a-zA-Z0-9_-]+/g, '[key]')            // OpenAI keys
      .replace(/key-[a-zA-Z0-9_-]+/g, '[key]')           // Anthropic keys
      .replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '[ip]') // IPs
      .slice(0, 200);
    log.error({ provider: provider.name, model, err: sanitized }, 'AI provider error.');
    throw new AiError(`Erreur du fournisseur IA (\u00ab ${provider.name} \u00bb). Réessayez ou changez de modèle.`);
  } finally {
    clearTimeout(timeout);
  }
}

export function listAvailableModels(providerType: 'openai' | 'anthropic'): string[] {
  const common: Record<string, string[]> = {
    openai: [
      'gpt-4o-mini',
      'gpt-4o',
      'gpt-4-turbo',
      'gpt-3.5-turbo',
      'deepseek-chat',
      'deepseek-reasoner',
      'llama-3.1-8b-instant',
      'mixtral-8x7b-32768',
    ],
    anthropic: ['claude-3-5-haiku-latest', 'claude-3-5-sonnet-latest', 'claude-3-haiku-latest', 'claude-3-opus-latest'],
  };
  return common[providerType] ?? [];
}
