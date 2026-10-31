import { Router, type RequestHandler } from 'express';
import * as controller from '../controllers/import.controller.js';
import { requireAuth } from '../middleware/auth.js';

/**
 * Перенос музыки (docs/API.md, раздел Import). Монтируется на `/api/import`.
 * Лимит частоты ставится после requireAuth: ключ счётчика - пользователь.
 */
export function createImportRouter(importLimiter: RequestHandler): Router {
  const router = Router();

  router.use(requireAuth);
  router.post('/parse', importLimiter, controller.parse);
  router.post('/link', importLimiter, controller.link);
  router.post('/match', importLimiter, controller.match);
  router.post('/apply', controller.apply);

  return router;
}
