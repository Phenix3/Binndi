import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { sql } from 'drizzle-orm';
import { config } from './config.js';
import { db } from './db.js';
import { logger } from './services/logger.js';
import { users } from './schema.js';
import { globalLimiter, authLimiter, registerLimiter, adminLimiter } from './middleware/rateLimit.js';

import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import documentRoutes from './routes/documents.js';
import creditRoutes from './routes/credits.js';
import paymentRoutes from './routes/payments.js';
import userGdprRoutes from './routes/user.js';
import userRoutes from './routes/users.js';
import adminRoutes from './routes/admin.js';
import apiRoutes from './routes/api/index.js';

const log = logger.child({ module: 'http' });

/** Application Express complète, sans écoute ni tâches de fond (voir index.ts). */
export function createApp(): express.Express {
  const app = express();
  if (config.nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }
  app.use(helmet());
  app.use(cors({ origin: config.frontendOrigin === '*' ? true : config.frontendOrigin.split(','), credentials: true }));
  app.use(express.json({
    limit: '2mb',
    // Corps brut conservé pour vérifier la signature du webhook de paiement.
    verify: (req, _res, buf) => {
      if ((req as express.Request).originalUrl.startsWith('/api/payments/webhook/')) {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      }
    },
  }));
  app.use(cookieParser());

  app.use(globalLimiter);

  app.get('/api/health', async (_req, res) => {
    try {
      const result = await db.select({ count: sql`count(*)` }).from(users);
      res.json({ ok: true, name: 'Binndi API', users: Number(result[0]?.count ?? 0), time: new Date().toISOString() });
    } catch {
      res.json({ ok: true, name: 'Binndi API', users: 0, time: new Date().toISOString() });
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

  return app;
}
