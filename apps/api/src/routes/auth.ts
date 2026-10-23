import { Router } from 'express';
import * as controller from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.js';

// Лимиты частоты для login/register/yandex-callback/refresh навешиваются в app.ts ДО разбора тела
// запроса (express.json), чтобы считались все запросы, включая с битым или огромным телом.
export function createAuthRouter(): Router {
  const router = Router();

  router.post('/register', controller.register);
  router.post('/login', controller.login);
  router.post('/yandex/callback', controller.yandexCallback);
  router.post('/refresh', controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', requireAuth, controller.me);
  router.get('/yandex/url', controller.yandexUrl);

  return router;
}
