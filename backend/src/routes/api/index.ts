import { Router } from 'express';
import { requireApiKey } from '../../middleware/apiAuth.js';
import documentsRouter from './documents.js';
import formatsRouter from './formats.js';
import usageRouter from './usage.js';
import keysRouter from './keys.js';
import billingRouter from './billing.js';
import webhooksRouter from './webhooks.js';

const router = Router();

// Toutes les routes /api/v1 nécessitent une clé API valide
router.use(requireApiKey);

// Santé de l'API B2B (info tenant)
router.get('/tenant', (req, res) => {
  const apiReq = req as unknown as { tenantId?: number };
  res.json({ data: { tenantId: apiReq.tenantId } });
});

router.use('/documents', documentsRouter);
router.use('/formats', formatsRouter);
router.use('/usage', usageRouter);
router.use('/keys', keysRouter);
router.use('/billing', billingRouter);
router.use('/webhooks', webhooksRouter);

export default router;
