import type { CookieOptions, Response } from 'express';
import { env } from '../config/env.js';
import {
  AUTH_COOKIE_PATH,
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_TTL_SEC,
  REFRESH_COOKIE,
  REFRESH_TOKEN_TTL_SEC,
} from './auth-constants.js';

function baseOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    path: AUTH_COOKIE_PATH,
  };
}

export function setRefreshCookie(res: Response, token: string): void {
  res.cookie(REFRESH_COOKIE, token, { ...baseOptions(), maxAge: REFRESH_TOKEN_TTL_SEC * 1000 });
}

/** Max-Age=0 с теми же атрибутами, что при установке. */
export function clearRefreshCookie(res: Response): void {
  res.cookie(REFRESH_COOKIE, '', { ...baseOptions(), maxAge: 0 });
}

export function setOauthStateCookie(res: Response, state: string): void {
  res.cookie(OAUTH_STATE_COOKIE, state, { ...baseOptions(), maxAge: OAUTH_STATE_TTL_SEC * 1000 });
}

export function clearOauthStateCookie(res: Response): void {
  res.cookie(OAUTH_STATE_COOKIE, '', { ...baseOptions(), maxAge: 0 });
}
