import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config, assertSafeConfig } from './config.js';
import { seed } from './data/seed.js';
import { db } from './db.js';
import { logger } from './services/logger.js';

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
import { resetMonthlyUsage } from './services/billing.js';
import { globalLimiter, authLimiter, registerLimiter, adminLimiter } from './middleware/rateLimit.js';

const log = logger.child({ module: 'startup' });

// Validation de la configuration (secrets) avant tout effet de bord :
// en production, JWT_SECRET de développement ou PORT invalide → exit 1.
assertSafeConfig();

seed();

// Balayage des délais de grâce proches de l'expiration : alerte les admins
// (in-app + e-mail) quand un compte « Averti » approche de la fin de sa fenêtre.
// Au démarrage puis toutes les 30 minutes. Ne lève jamais (fire-and-forget).
const GRACE_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
function runGraceSweep() {
  try {
    const created = sweepGraceExpirations();
    if (created > 0) log.info({ count: created }, 'Alerte(s) d\'expiration de délai de grâce émise(s).');
  } catch (err) {
    log.error({ err }, 'Échec du balayage des expirations de délai de grâce.');
  }
}
runGraceSweep();
setInterval(runGraceSweep, GRACE_SWEEP_INTERVAL_MS);

// Balayage des relances du sondage d'acceptation (B4 phase 3) : e-mail unique aux remises
// sans verdict plus anciennes que `acceptance_reminder_days` jours (0 = désactivé).
// Au démarrage puis toutes les 30 minutes. Ne lève jamais (fire-and-forget).
const REMINDER_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
function runReminderSweep() {
  sweepAcceptanceReminders()
    .then((sent) => {
      if (sent > 0) log.info({ count: sent }, 'Relance(s) de sondage d\'acceptation envoyée(s).');
    })
    .catch((err) => {
      log.error({ err }, 'Échec du balayage des relances de sondage.');
    });
}
runReminderSweep();
setInterval(runReminderSweep, REMINDER_SWEEP_INTERVAL_MS);

// Balayage des paiements en attente expirés : annule les paiements > 15 min.
// Au démarrage puis toutes les 5 minutes.
const PAYMENT_EXPIRE_INTERVAL_MS = 5 * 60 * 1000;
function runPaymentExpire() {
  try {
    const expired = expirePendingPayments();
    if (expired > 0) log.info({ count: expired }, 'Paiement(s) en attente expiré(s).');
  } catch (err) {
    log.error({ err }, 'Échec du balayage des paiements expirés.');
  }
}
runPaymentExpire();
setInterval(runPaymentExpire, PAYMENT_EXPIRE_INTERVAL_MS);

// Balayage de rétention des données (Phase 2 sécurité) : purge les webhook_payloads,
// audit_logs et paiements échoués selon les politiques définies.
// Au démarrage puis toutes les 6 heures.
const RETENTION_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;
function runRetention() {
  try {
    const result = runRetentionSweep();
    const total = result.webhooks + result.auditLogs + result.failedPayments;
    if (total > 0) {
      log.info(
        { auditLogs: result.auditLogs, webhooks: result.webhooks, failedPayments: result.failedPayments },
        'Sweep de rétention : données purgées.'
      );
    }
  } catch (err) {
    log.error({ err }, 'Échec du balayage de rétention des données.');
  }
}
runRetention();
setInterval(runRetention, RETENTION_SWEEP_INTERVAL_MS);

const app = express();
// H4 sécurité : trust proxy quand derrière un reverse proxy (Nginx/Caddy) —
// permet extractIp() de lire X-Forwarded-For correctement.
if (config.nodeEnv === 'production') {
  app.set('trust proxy', 1); // fait confiance au premier hop
}
app.use(helmet());
app.use(cors({ origin: config.frontendOrigin === '*' ? true : config.frontendOrigin.split(','), credentials: true }));
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// Rate limiting global (100 req / 15 min / IP)
app.use(globalLimiter);

app.get('/api/health', (_req, res) => {
  const users = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  res.json({ ok: true, name: 'AfroDocs API', users, time: new Date().toISOString() });
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', registerLimiter);
app.use('/api/auth', authRoutes);
app.use('/api', catalogRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/credits', creditRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/user', userGdprRoutes);
app.use('/api/admin/users', adminLimiter, userRoutes);
app.use('/api/admin', adminLimiter, adminRoutes);
app.use('/api/v1', apiRoutes);

app.use((req, res) => {
  res.status(404).json({ error: `Route introuvable : ${req.method} ${req.path}` });
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  log.error({ err }, 'Erreur non gérée');
  res.status(500).json({ error: 'Erreur interne du serveur' });
});

// Balayage de reset mensuel des quotas d'usage (1er du mois, 00:05 UTC).
// Au démarrage puis tous les jours à minuit UTC (vérifie le jour dans la fonction).
// Ne lève jamais (fire-and-forget).
const MONTHLY_RESET_INTERVAL_MS = 24 * 60 * 60 * 1000;
function runMonthlyReset() {
  try {
    const now = new Date();
    // Exécuter uniquement le 1er du mois à minuit UTC
    if (now.getUTCDate() === 1 && now.getUTCHours() === 0 && now.getUTCMinutes() < 30) {
      const result = resetMonthlyUsage();
      if (result.resetCount > 0) {
        log.info({ count: result.resetCount }, 'Reset mensuel des compteurs d\'usage.');
      }
    }
  } catch (err) {
    log.error({ err }, 'Échec du reset mensuel des quotas.');
  }
}
runMonthlyReset();
setInterval(runMonthlyReset, MONTHLY_RESET_INTERVAL_MS);

app.listen(config.port, config.host, () => {
  log.info({ host: config.host, port: config.port, env: config.nodeEnv }, 'AfroDocs API en écoute.');
});
