import type { Request, RequestHandler, Response } from 'express';
import {
  loginSchema,
  registerSchema,
  yandexCallbackSchema,
  type ApiSuccess,
  type AuthResponse,
  type MeResponse,
  type YandexUrlResponse,
} from '@volna/shared';
import { OAUTH_STATE_COOKIE, REFRESH_COOKIE } from '../lib/auth-constants.js';
import {
  clearOauthStateCookie,
  clearRefreshCookie,
  setOauthStateCookie,
  setRefreshCookie,
} from '../lib/cookies.js';
import { HttpError } from '../middleware/errors.js';
import * as authService from '../services/auth.service.js';
import * as sessionService from '../services/session.service.js';
import { toPublicUser } from '../services/user.service.js';
import * as yandexService from '../services/yandex-auth.service.js';

function clientMeta(req: Request): sessionService.ClientMeta {
  return {
    userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
    ip: req.ip ?? null,
  };
}

function cookie(req: Request, name: string): string | undefined {
  const value: unknown = req.cookies?.[name];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function sendSession(res: Response, status: number, session: sessionService.SessionResult): void {
  setRefreshCookie(res, session.refreshToken);
  const body: ApiSuccess<AuthResponse> = {
    data: { accessToken: session.accessToken, user: session.user },
  };
  res.status(status).json(body);
}

export const register: RequestHandler = async (req, res) => {
  const input = registerSchema.parse(req.body ?? {});
  sendSession(res, 201, await authService.register(input, clientMeta(req)));
};

export const login: RequestHandler = async (req, res) => {
  const input = loginSchema.parse(req.body ?? {});
  sendSession(res, 200, await authService.login(input, clientMeta(req)));
};

export const refresh: RequestHandler = async (req, res) => {
  try {
    const session = await sessionService.rotateSession(
      cookie(req, REFRESH_COOKIE),
      clientMeta(req),
    );
    sendSession(res, 200, session);
  } catch (error) {
    // при любой ошибке сессии cookie больше не нужна
    if (error instanceof HttpError) clearRefreshCookie(res);
    throw error;
  }
};

export const logout: RequestHandler = async (req, res) => {
  await sessionService.revokeSession(cookie(req, REFRESH_COOKIE));
  clearRefreshCookie(res);
  const body: ApiSuccess<null> = { data: null };
  res.json(body);
};

export const me: RequestHandler = (req, res) => {
  // requireAuth гарантирует наличие пользователя
  const body: ApiSuccess<MeResponse> = { data: { user: toPublicUser(req.user!) } };
  res.json(body);
};

export const yandexUrl: RequestHandler = async (_req, res) => {
  const { url, state } = await yandexService.createYandexAuthUrl();
  setOauthStateCookie(res, state);
  const body: ApiSuccess<YandexUrlResponse> = { data: { url } };
  res.json(body);
};

export const yandexCallback: RequestHandler = async (req, res) => {
  try {
    const input = yandexCallbackSchema.parse(req.body ?? {});
    const session = await yandexService.yandexCallback(
      input,
      cookie(req, OAUTH_STATE_COOKIE),
      clientMeta(req),
    );
    clearOauthStateCookie(res);
    sendSession(res, 200, session);
  } catch (error) {
    // state одноразовый: после любой попытки cookie не нужна
    clearOauthStateCookie(res);
    throw error;
  }
};
