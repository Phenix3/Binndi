import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config, assertSafeConfig } from './config.js';
import { seed } from './data/seed.js';
import { db, runMigrations, closePool } from './db.js';
import { logger } from './services/logger.js';
import { users } from './schema.js';
import { sql } from 'drizzle-orm';

import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import documentRoutes from './routes/documents.js';
import creditRoutes from './routes/credits.js';
import paymentRoutes from './routes/payments.js';
import userGdprRoutes from './routes/user.js';
import userRoutes from './routes/users.js';
import adminRoutes from './routes/admin.js';
import apiRoutes from './routes/api/index.js';
import { sweepGraceExpirations } from './services/notifications.js';
import { sweepAcceptanceReminders } from './services/acceptance.js';
import { expirePendingPayments } from './services/payment.js';
import { runRetentionSweep } from './services/retention.js';
import { globalLimiter, authLimiter, registerLimiter, adminLimiter } from './middleware/rateLimit.js';

const log = logger.child({ module: 'startup' });

// Filet de sécurité : une promesse rejetée hors requête (tâche de fond, appel
// non awaité) est journalisée au lieu d'arrêter le processus. Les erreurs des
// handlers async sont, elles, transmises au middleware d'erreur par Express 5.
process.on('unhandledRejection', (reason) => {
  log.error({ err: reason }, 'Promesse rejetée non gérée.');
});

async function bootstrap(): Promise<void> {
  // Validation de la configuration avant tout effet de bord
  assertSafeConfig();

  // Application des migrations Drizzle au démarrage
  await runMigrations();

  // Seed idempotent
  await seed();

  // Balayage des délais de grâce proches de l'expiration
  const GRACE_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
  function runGraceSweep() {
    sweepGraceExpirations()
      .then((created) => {
        if (created > 0) log.info({ count: created }, 'Alerte(s) d\'expiration de délai de grâce émise(s).');
      })
      .catch((err) => log.error({ err }, 'Échec du balayage des expirations de délai de grâce.'));
  }
  runGraceSweep();
  setInterval(runGraceSweep, GRACE_SWEEP_INTERVAL_MS);

  // Balayage des relances du sondage d'acceptation (B4 phase 3)
  const REMINDER_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
  function runReminderSweep() {
    sweepAcceptanceReminders()
      .then((sent) => {
        if (sent > 0) log.info({ count: sent }, 'Relance(s) de sondage d\'acceptation envoyée(s).');
      })
      .catch((err) => log.error({ err }, 'Échec du balayage des relances de sondage.'));
  }
  runReminderSweep();
  setInterval(runReminderSweep, REMINDER_SWEEP_INTERVAL_MS);

  // Balayage des paiements en attente expirés
  const PAYMENT_EXPIRE_INTERVAL_MS = 5 * 60 * 1000;
  function runPaymentExpire() {
    expirePendingPayments()
      .then((expired) => {
        if (expired > 0) log.info({ count: expired }, 'Paiement(s) en attente expiré(s).');
      })
      .catch((err) => log.error({ err }, 'Échec du balayage des paiements expirés.'));
  }
  runPaymentExpire();
  setInterval(runPaymentExpire, PAYMENT_EXPIRE_INTERVAL_MS);

  // Balayage de rétention des données
  const RETENTION_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;
  function runRetention() {
    runRetentionSweep()
      .then((result) => {
        const total = result.webhooks + result.auditLogs + result.failedPayments;
        if (total > 0) {
          log.info(
            { auditLogs: result.auditLogs, webhooks: result.webhooks, failedPayments: result.failedPayments },
            'Sweep de rétention : données purgées.',
          );
        }
      })
      .catch((err) => log.error({ err }, 'Échec du balayage de rétention des données.'));
  }
  runRetention();
  setInterval(runRetention, RETENTION_SWEEP_INTERVAL_MS);

  const app = express();
  if (config.nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }
  app.use(helmet());
  app.use(cors({ origin: config.frontendOrigin === '*' ? true : config.frontendOrigin.split(','), credentials: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(cookieParser());

  app.use(globalLimiter);

  app.get('/api/health', async (_req, res) => {
    try {
      const result = await db.select({ count: sql`count(*)` }).from(users);
      res.json({ ok: true, name: 'AfroDocs API', users: Number(result[0]?.count ?? 0), time: new Date().toISOString() });
    } catch {
      res.json({ ok: true, name: 'AfroDocs API', users: 0, time: new Date().toISOString() });
    }
  });

  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', registerLimiter);
  app.use('/api/auth', authRoutes);
  app.use('/api', catalogRoutes);
  app.use('/api/documents', documentRoutes);
  app.use('/api/credits', creditRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/user', userGdprRoutes);
  // Limiteur admin monté une seule fois : /api/admin/users ne compte pas double.
  app.use('/api/admin', adminLimiter);
  app.use('/api/admin/users', userRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/v1', apiRoutes);

  app.use((req, res) => {
    res.status(404).json({ error: `Route introuvable : ${req.method} ${req.path}` });
  });

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    log.error({ err }, 'Erreur non gérée');
    res.status(500).json({ error: 'Erreur interne du serveur' });
  });

  app.listen(config.port, config.host, () => {
    log.info({ host: config.host, port: config.port, env: config.nodeEnv }, 'AfroDocs API en écoute.');
  });

  // Arrêt propre
  process.on('SIGTERM', async () => {
    log.info('SIGTERM reçu, arrêt du serveur…');
    await closePool();
    process.exit(0);
  });
}

bootstrap().catch((err) => {
  log.error({ err }, 'Échec du démarrage du serveur.');
  process.exit(1);
});
