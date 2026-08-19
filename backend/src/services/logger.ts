import pino from 'pino';
import { config } from '../config.js';

/**
 * Logger structuré (Phase 3 sécurité) — remplace tous les console.log/error/warn.
 *
 * - Format JSON en production (facile à shipper vers Grafana, Datadog, etc.)
 * - Format coloré lisible en développement
 * - Niveaux : trace < debug < info < warn < error < fatal
 * - Niveau configurable via variable d'environnement LOG_LEVEL (défaut: info)
 *
 * Usage :
 *   import { logger } from './logger.js';
 *   logger.info({ userId: 123, action: 'login' }, 'Utilisateur connecté');
 *   logger.error({ err, orderId: 456 }, 'Échec du webhook');
 */

const level = process.env.LOG_LEVEL || (config.nodeEnv === 'production' ? 'info' : 'debug');

export const logger = pino({
  level,
  // En production : JSON sur stdout (structuré, shipable).
  // En développement : pino-pretty pour la lisibilité.
  ...(config.nodeEnv !== 'production'
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        },
      }
    : {}),
});

/**
 * Créer un sous-logger avec un préfixe de contexte (ex: module name).
 * Le child hérite du parent et ajoute des champs par défaut.
 *
 * Ex: const log = logger.child({ module: 'payment' });
 *     log.info({ orderId: 1 }, 'Paiement initié');
 */
export function createChildLogger(module: string): pino.Logger {
  return logger.child({ module });
}
