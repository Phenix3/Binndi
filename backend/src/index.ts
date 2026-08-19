import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config, assertSafeConfig } from './config.js';
import { seed } from './data/seed.js';
import { db } from './db.js';

import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import documentRoutes from './routes/documents.js';
import creditRoutes from './routes/credits.js';
import paymentRoutes from './routes/payments.js';
import userGdprRoutes from './routes/user.js';
import userRoutes from './routes/users.js';
import adminRoutes from './routes/admin.js';
import { sweepGraceExpirations } from './services/notifications.js';
import { sweepAcceptanceReminders } from './services/acceptance.js';
import { expirePendingPayments } from './services/payment.js';
import { globalLimiter, authLimiter, registerLimiter } from './middleware/rateLimit.js';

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
    if (created > 0) console.log(`[notifications] ${created} alerte(s) d'expiration de délai de grâce émise(s).`);
  } catch (err) {
    console.error('[notifications] Échec du balayage des expirations :', err instanceof Error ? err.message : err);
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
      if (sent > 0) console.log(`[acceptance] ${sent} relance(s) de sondage envoyée(s).`);
    })
    .catch((err) => {
      console.error('[acceptance] Échec du balayage des relances :', err instanceof Error ? err.message : err);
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
    if (expired > 0) console.log(`[payment] ${expired} paiement(s) en attente expiré(s).`);
  } catch (err) {
    console.error('[payment] Échec du balayage des paiements :', err instanceof Error ? err.message : err);
  }
}
runPaymentExpire();
setInterval(runPaymentExpire, PAYMENT_EXPIRE_INTERVAL_MS);

const app = express();
app.use(helmet());
app.use(cors({ origin: config.frontendOrigin === '*' ? true : config.frontendOrigin.split(','), credentials: true }));
app.use(express.json({ limit: '2mb' }));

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
app.use('/api/admin/users', userRoutes);
app.use('/api/admin', adminRoutes);

app.use((req, res) => {
  res.status(404).json({ error: `Route introuvable : ${req.method} ${req.path}` });
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Erreur interne du serveur' });
});

app.listen(config.port, config.host, () => {
  console.log(`[AfroDocs API] en écoute sur http://${config.host}:${config.port}`);
});
