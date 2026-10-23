import { Router, type RequestHandler } from 'express';
import * as controller from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.js';

export interface AuthRouterLimiters {
  authLimiter: RequestHandler;
  refreshLimiter: RequestHandler;
}

export function createAuthRouter({ authLimiter, refreshLimiter }: AuthRouterLimiters): Router {
  const router = Router();

  // login, register и yandex/callback делят один счётчик (один экземпляр limiter)
  router.post('/register', authLimiter, controller.register);
  router.post('/login', authLimiter, controller.login);
  router.post('/yandex/callback', authLimiter, controller.yandexCallback);
  router.post('/refresh', refreshLimiter, controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', requireAuth, controller.me);
  router.get('/yandex/url', controller.yandexUrl);

  return router;
}
