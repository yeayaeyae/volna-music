import { Router } from 'express';
import type { ApiSuccess, HealthStatus } from '@volna/shared';
import { checkDb } from '../db/sequelize.js';
import { checkStorage } from '../media/storage.js';

export const healthRouter = Router();

healthRouter.get('/', async (_req, res) => {
  const [dbUp, storageUp] = await Promise.all([checkDb(), checkStorage()]);
  const ok = dbUp && storageUp;
  const body: ApiSuccess<HealthStatus> = {
    data: {
      status: ok ? 'ok' : 'degraded',
      db: dbUp ? 'up' : 'down',
      storage: storageUp ? 'up' : 'down',
      uptimeSec: Math.round(process.uptime()),
    },
  };
  res.status(ok ? 200 : 503).json(body);
});
