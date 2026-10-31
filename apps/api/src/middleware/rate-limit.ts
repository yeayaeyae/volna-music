import type { Request, RequestHandler } from 'express';
import { rateLimit, type RateLimitInfo } from 'express-rate-limit';
import { env } from '../config/env.js';
import { HttpError } from './errors.js';

export interface RateLimitConfig {
  windowMs: number;
  /** login + register + yandex/callback: общий счётчик на IP */
  authMax: number;
  refreshMax: number;
  /** гостевые stream-url: на IP за окно */
  guestStreamMax: number;
  /** import/parse, link, match: на пользователя, общий счётчик */
  importMax: number;
}

export const defaultRateLimitConfig = (): RateLimitConfig => ({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  authMax: env.RATE_LIMIT_AUTH_MAX,
  refreshMax: env.RATE_LIMIT_REFRESH_MAX,
  guestStreamMax: env.RATE_LIMIT_GUEST_STREAM_MAX,
  importMax: env.RATE_LIMIT_IMPORT_MAX,
});

function limiter(
  limit: number,
  windowMs: number,
  skip?: (req: Request) => boolean,
  keyGenerator?: (req: Request) => string,
): RequestHandler {
  return rateLimit({
    ...(skip ? { skip } : {}),
    ...(keyGenerator ? { keyGenerator } : {}),
    windowMs,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    handler: (req, res, next) => {
      const info = (req as unknown as { rateLimit?: RateLimitInfo }).rateLimit;
      const resetTime = info?.resetTime?.getTime() ?? Date.now() + windowMs;
      const maxSec = Math.ceil(windowMs / 1000);
      const retryAfter = Math.min(maxSec, Math.max(1, Math.ceil((resetTime - Date.now()) / 1000)));
      res.setHeader('Retry-After', String(retryAfter));
      next(new HttpError(429, 'RATE_LIMITED', 'Слишком много попыток, повторите через минуту'));
    },
  });
}

/** Каждый вызов создаёт новые счётчики в памяти процесса (в тестах - по одному на createApp). */
export function createAuthLimiters(config: RateLimitConfig) {
  return {
    authLimiter: limiter(config.authMax, config.windowMs),
    refreshLimiter: limiter(config.refreshMax, config.windowMs),
    // авторизованных (есть Authorization) не ограничиваем
    guestStreamLimiter: limiter(
      config.guestStreamMax,
      config.windowMs,
      (req) => req.get('authorization') !== undefined,
    ),
    // ставится после requireAuth: ключ - пользователь (за общим NAT лимит не делится между людьми)
    importLimiter: limiter(
      config.importMax,
      config.windowMs,
      undefined,
      (req) => `user:${req.user?.id ?? 'anonymous'}`,
    ),
  };
}
