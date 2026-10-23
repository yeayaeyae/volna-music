import { env } from '../config/env.js';
import { HttpError } from '../middleware/errors.js';

// HTTP-клиент Яндекс OAuth. Вынесен в отдельный модуль, чтобы в тестах его подменять (vi.mock).

export const YANDEX_AUTHORIZE_URL = 'https://oauth.yandex.ru/authorize';
export const YANDEX_TOKEN_URL = 'https://oauth.yandex.ru/token';
export const YANDEX_INFO_URL = 'https://login.yandex.ru/info?format=json';
export const YANDEX_TIMEOUT_MS = 10_000;

export interface YandexProfile {
  id: string;
  login: string | null;
  defaultEmail: string | null;
  displayName: string | null;
  realName: string | null;
  defaultAvatarId: string | null;
  isAvatarEmpty: boolean;
}

const unavailable = () =>
  new HttpError(
    502,
    'YANDEX_UNAVAILABLE',
    'Яндекс сейчас недоступен, войдите по email или повторите позже',
  );
const authFailed = () =>
  new HttpError(400, 'YANDEX_AUTH_FAILED', 'Не удалось войти через Яндекс, попробуйте снова');

async function yandexFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(YANDEX_TIMEOUT_MS) });
  } catch {
    // таймаут, DNS, обрыв соединения
    throw unavailable();
  }
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json();
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

/** Обмен authorization code на access-токен Яндекса. */
export async function exchangeCodeForToken(code: string): Promise<string> {
  const res = await yandexFetch(YANDEX_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: env.YANDEX_CLIENT_ID,
      client_secret: env.YANDEX_CLIENT_SECRET,
    }),
  });
  if (res.status >= 500) throw unavailable();
  const body = await readJson(res);
  if (!res.ok) {
    // неверные ключи приложения - наша ошибка конфигурации, а не код пользователя
    if (body.error === 'invalid_client' || body.error === 'unauthorized_client') {
      throw unavailable();
    }
    throw authFailed();
  }
  const token = str(body.access_token);
  if (!token) throw unavailable();
  return token;
}

/** Профиль пользователя Яндекса по access-токену. */
export async function fetchYandexProfile(accessToken: string): Promise<YandexProfile> {
  const res = await yandexFetch(YANDEX_INFO_URL, {
    headers: { Authorization: `OAuth ${accessToken}`, Accept: 'application/json' },
  });
  if (res.status >= 500) throw unavailable();
  if (!res.ok) throw authFailed();
  const body = await readJson(res);
  const id = body.id === undefined || body.id === null ? null : String(body.id);
  if (!id) throw unavailable();
  return {
    id,
    login: str(body.login),
    defaultEmail: str(body.default_email),
    displayName: str(body.display_name),
    realName: str(body.real_name),
    defaultAvatarId: str(body.default_avatar_id),
    isAvatarEmpty: body.is_avatar_empty === true,
  };
}
