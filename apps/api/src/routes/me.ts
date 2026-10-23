import { Router } from 'express';
import * as settings from '../controllers/settings.controller.js';
import { requireAuth } from '../middleware/auth.js';

export const meRouter = Router();

meRouter.use(requireAuth);
meRouter.get('/settings', settings.getSettings);
meRouter.put('/settings', settings.putSettings);
