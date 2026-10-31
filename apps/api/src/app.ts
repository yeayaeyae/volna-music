import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { redactUrl } from './media/redact.js';
import { importBodyParser, settingsBodyParser } from './middleware/body.js';
import { errorHandler, notFound } from './middleware/errors.js';
import {
  createAuthLimiters,
  defaultRateLimitConfig,
  type RateLimitConfig,
} from './middleware/rate-limit.js';
import { createAuthRouter } from './routes/auth.js';
import { createCatalogRouter } from './routes/catalog.js';
import { configRouter } from './routes/config.js';
import { healthRouter } from './routes/health.js';
import { createImportRouter } from './routes/import.js';
import { meRouter } from './routes/me.js';
import { createMediaRouter } from './routes/media.js';
import { createPlaylistsRouter } from './routes/playlists.js';
import { createStreamRouter } from './routes/stream.js';
import { mountWeb, readIndexHtml, webCsp } from './web-static.js';

export interface AppOptions {
  /** переопределение лимитов частоты (в тестах); по умолчанию - из env */
  rateLimit?: Partial<RateLimitConfig>;
  /** число доверенных прокси; по умолчанию TRUST_PROXY из env */
  trustProxy?: number;
  /** отдавать собранный фронт и SPA-фолбэк; по умолчанию SERVE_WEB из env */
  serveWeb?: boolean;
  /** каталог сборки фронта; по умолчанию WEB_DIST_DIR из env */
  webDistDir?: string;
}

export function createApp(options: AppOptions = {}) {
  const app = express();

  app.disable('x-powered-by');
  // X-Forwarded-For учитывается только за доверенным прокси (Nginx)
  const trustProxy = options.trustProxy ?? env.TRUST_PROXY;
  app.set('trust proxy', trustProxy > 0 ? trustProxy : false);

  app.use(
    pinoHttp({
      enabled: env.NODE_ENV !== 'test',
      autoLogging: { ignore: (req) => req.url === '/api/health' },
      // токены и cookie не попадают в логи
      // Location редиректа стрима - это presigned URL целиком, его в логах быть не должно
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        'res.headers.location',
      ],
      // токен стрима (?token=) в URL запроса не пишем в лог
      serializers: {
        req: (req: { url?: string; query?: unknown }) => ({
          ...req,
          url: redactUrl(req.url),
          query: undefined,
        }),
      },
    }),
  );
  const serveWeb = options.serveWeb ?? env.SERVE_WEB;
  const webDistDir = options.webDistDir ?? env.WEB_DIST_DIR;
  app.use(
    helmet(
      serveWeb
        ? {
            // CSP под фронт: инлайн-скрипт темы по хэшу, аудио с адреса хранилища (presigned URL)
            contentSecurityPolicy: {
              useDefaults: false,
              directives: webCsp(
                readIndexHtml(webDistDir),
                env.STORAGE_DRIVER === 's3' ? new URL(env.S3_PUBLIC_ENDPOINT).origin : undefined,
                env.WEB_ORIGIN.startsWith('https://'),
              ),
            },
          }
        : undefined,
    ),
  );
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));

  // Лимиты частоты - до разбора тела: считаются все запросы (в т.ч. с битым JSON),
  // а тяжёлые тела не разбираются после исчерпания лимита.
  const { authLimiter, refreshLimiter, guestStreamLimiter, importLimiter } = createAuthLimiters({
    ...defaultRateLimitConfig(),
    ...options.rateLimit,
  });
  // login, register и yandex/callback делят один счётчик (один экземпляр limiter)
  app.post(['/api/auth/register', '/api/auth/login', '/api/auth/yandex/callback'], authLimiter);
  app.post('/api/auth/refresh', refreshLimiter);

  // тело настроек - не более 4 КБ (по сырому телу), превышение -> 400 VALIDATION_ERROR;
  // уже разобранное тело повторно глобальным парсером не читается
  app.use('/api/me/settings', settingsBodyParser);
  app.use('/api/import', importBodyParser);
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.use('/api/health', healthRouter);
  app.use('/api/config', configRouter);
  app.use('/api/import', createImportRouter(importLimiter));
  app.use('/api/auth', createAuthRouter());
  app.use('/api/me', meRouter);
  app.use('/api/playlists', createPlaylistsRouter());
  app.use('/api/tracks', createStreamRouter(guestStreamLimiter));
  app.use('/api', createCatalogRouter());
  app.use('/media', createMediaRouter());

  // «всё в одном»: фронт после /api и /media, чтобы неизвестный /api/* оставался JSON-404
  if (serveWeb) mountWeb(app, webDistDir, { origin: env.WEB_ORIGIN });

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
