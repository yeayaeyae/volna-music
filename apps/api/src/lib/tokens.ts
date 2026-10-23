import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import type { UserRole } from '@volna/shared';
import { USER_ROLES } from '@volna/shared';
import { env } from '../config/env.js';
import { ACCESS_TOKEN_TTL_SEC } from './auth-constants.js';

const accessKey = () => new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export interface AccessClaims {
  userId: number;
  role: UserRole;
}

export async function signAccessToken(userId: number, role: UserRole): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(String(userId))
    .setIssuedAt(now)
    .setExpirationTime(now + ACCESS_TOKEN_TTL_SEC)
    .sign(accessKey());
}

/** Возвращает claims или null, если токен подделан, просрочен или имеет неверную структуру. */
export async function verifyAccessToken(token: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, accessKey(), { algorithms: ['HS256'] });
    const userId = Number(payload.sub);
    const role = payload.role;
    if (!Number.isInteger(userId) || userId <= 0) return null;
    if (typeof role !== 'string' || !(USER_ROLES as readonly string[]).includes(role)) return null;
    return { userId, role: role as UserRole };
  } catch {
    return null;
  }
}

/** Непрозрачный refresh-токен: 32 случайных байта (256 бит), base64url. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
