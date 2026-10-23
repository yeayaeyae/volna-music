import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/errors.js';
import {
  createAuthLimiters,
  defaultRateLimitConfig,
  type RateLimitConfig,
} from './middleware/rate-limit.js';
import { createAuthRouter } from './routes/auth.js';
import { healthRouter } from './routes/health.js';
import { meRouter } from './routes/me.js';

export interface AppOptions {
  /** переопределение лимитов частоты (в тестах); по умолчанию - из env */
  rateLimit?: Partial<RateLimitConfig>;
  /** число доверенных прокси; по умолчанию TRUST_PROXY из env */
  trustProxy?: number;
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
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    }),
  );
  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const limiters = createAuthLimiters({ ...defaultRateLimitConfig(), ...options.rateLimit });

  app.use('/api/health', healthRouter);
  app.use('/api/auth', createAuthRouter(limiters));
  app.use('/api/me', meRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
