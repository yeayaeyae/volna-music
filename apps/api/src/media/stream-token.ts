import { jwtVerify, SignJWT } from 'jose';
import { env } from '../config/env.js';

/** Время жизни ссылки на стрим: 30 минут (USER_STORIES, US-13). */
export const STREAM_TOKEN_TTL_SEC = 1800;
const AUDIENCE = 'stream';

const key = () => new TextEncoder().encode(env.JWT_ACCESS_SECRET);

export interface StreamClaims {
  /** null - гость (sub = "guest") */
  userId: number | null;
  trackId: number;
}

/**
 * Токен для `<audio src>`: браузер не шлёт Authorization, поэтому доступ к одному треку
 * подтверждается подписанным токеном в query. aud=stream отличает его от access-токена
 * (у того нет aud и есть role), так что один не принимается вместо другого.
 */
export async function signStreamToken(
  userId: number | null,
  trackId: number,
  now: Date = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + STREAM_TOKEN_TTL_SEC;
  const token = await new SignJWT({ tid: trackId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId === null ? 'guest' : String(userId))
    .setAudience(AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(key());
  return { token, expiresAt: new Date(exp * 1000) };
}

/** Claims или null: подделан, просрочен, не stream-токен, неверная структура. */
export async function verifyStreamToken(token: string): Promise<StreamClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(), {
      algorithms: ['HS256'],
      audience: AUDIENCE,
    });
    const userId = payload.sub === 'guest' ? null : Number(payload.sub);
    const trackId = payload.tid;
    if (userId !== null && (!Number.isInteger(userId) || userId <= 0)) return null;
    if (typeof trackId !== 'number' || !Number.isInteger(trackId) || trackId <= 0) return null;
    return { userId, trackId };
  } catch {
    return null;
  }
}
