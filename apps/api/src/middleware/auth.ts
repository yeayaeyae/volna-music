import type { RequestHandler } from 'express';
import type { UserRole } from '@volna/shared';
import { verifyAccessToken } from '../lib/tokens.js';
import { HttpError } from './errors.js';
import { accountBlocked } from '../services/session.service.js';
import { findUserById } from '../services/user.service.js';
import type { User } from '../models/index.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Текущий пользователь; заполняется middleware requireAuth (данные из БД, не из claims). */
    user?: User;
  }
}

const unauthorized = () => new HttpError(401, 'UNAUTHORIZED', 'Требуется авторизация');

/** Требует `Authorization: Bearer <access>`; роль и блокировка берутся из БД. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const header = req.get('authorization');
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header) : null;
  if (!match?.[1]) throw unauthorized();

  const claims = await verifyAccessToken(match[1]);
  if (!claims) throw unauthorized();

  const user = await findUserById(claims.userId);
  if (!user) throw unauthorized();
  if (user.blockedAt) throw accountBlocked();

  req.user = user;
  next();
};

/** Доступ только перечисленным ролям; включает requireAuth. */
export function requireRole(...roles: UserRole[]): RequestHandler[] {
  const check: RequestHandler = (req, _res, next) => {
    if (!req.user) throw unauthorized();
    if (!roles.includes(req.user.role)) {
      throw new HttpError(403, 'FORBIDDEN', 'Недостаточно прав');
    }
    next();
  };
  return [requireAuth, check];
}

/**
 * Токен необязателен: без заголовка Authorization запрос идёт как гостевой (`req.user` не задан),
 * но если заголовок передан, он обязан быть валидным (как в requireAuth).
 */
export const optionalAuth: RequestHandler = async (req, res, next) => {
  if (req.get('authorization') === undefined) {
    next();
    return;
  }
  await requireAuth(req, res, next);
};
