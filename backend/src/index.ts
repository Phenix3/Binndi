import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { seed } from './data/seed.js';
import { db } from './db.js';

import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import documentRoutes from './routes/documents.js';
import creditRoutes from './routes/credits.js';
import userRoutes from './routes/users.js';
import adminRoutes from './routes/admin.js';

seed();

const app = express();
app.use(helmet());
app.use(cors({ origin: config.frontendOrigin === '*' ? true : config.frontendOrigin.split(','), credentials: true }));
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  const users = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
  res.json({ ok: true, name: 'AfroDocs API', users, time: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api', catalogRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/credits', creditRoutes);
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
