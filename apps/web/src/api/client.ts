import type { ApiError } from '@volna/shared';
import { refreshSession } from '../auth/refresh';
import { useAuthStore, waitForSessionRestore } from '../auth/authStore';
import { ApiRequestError, parseRetryAfter } from './requestError';

export { ApiRequestError } from './requestError';

export interface ApiFetchInit extends Omit<RequestInit, 'body' | 'credentials'> {
  /** Тело как объект — будет отправлено как JSON. */
  json?: unknown;
  /**
   * true (по умолчанию) — добавить Bearer и при 401 один раз обновить сессию и повторить запрос.
   * false — для самих эндпоинтов /auth/* (cookie уходят всегда, Bearer не нужен).
   */
  auth?: boolean;
}

/**
 * fetch к /api с credentials: 'include'. Для защищённых запросов добавляет Bearer;
 * получив 401, делает ровно один refresh (single-flight, см. auth/refresh.ts) и повторяет запрос.
 * Если refresh не удался — сессия очищена, возвращается исходный ответ 401.
 */
export async function apiFetch(path: string, init: ApiFetchInit = {}): Promise<Response> {
  const { json, auth = true, headers: initHeaders, ...rest } = init;

  const send = (token: string | null) => {
    const headers = new Headers(initHeaders);
    if (json !== undefined) headers.set('Content-Type', 'application/json');
    headers.set('Accept', 'application/json');
    if (auth && token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(`/api${path}`, {
      ...rest,
      headers,
      credentials: 'include',
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
  };

  // стартовый refresh ещё идёт: ждём, чтобы запрос ушёл уже с токеном (W4F-01)
  if (auth) await waitForSessionRestore();

  const usedToken = auth ? useAuthStore.getState().accessToken : null;
  const res = await send(usedToken);
  if (!auth || res.status !== 401) return res;

  const { status, accessToken } = useAuthStore.getState();
  // гостю обновлять нечего: сессии нет (refresh при старте уже вернул 401)
  if (status === 'guest' && !usedToken) return res;

  // токен уже обновили (параллельный запрос или другая вкладка) — просто повторяем с новым
  let fresh = accessToken && accessToken !== usedToken ? accessToken : null;
  if (!fresh) {
    const outcome = await refreshSession();
    fresh = outcome === 'ok' ? useAuthStore.getState().accessToken : null;
  }
  if (!fresh) return res;
  return send(fresh);
}

export interface ApiResult<T, M = unknown> {
  data: T;
  meta: M | undefined;
  /** HTTP-статус успешного ответа (например, 201 создано / 200 уже было). */
  status: number;
}

/** Запрос + разбор единого формата { data, meta } / { error }. Ошибки — ApiRequestError. */
export async function apiRequest<T, M = unknown>(
  path: string,
  init: ApiFetchInit = {},
): Promise<ApiResult<T, M>> {
  let res: Response;
  try {
    res = await apiFetch(path, init);
  } catch {
    throw new ApiRequestError(0, 'NETWORK', 'Сервер недоступен');
  }

  const body = (await res.json().catch(() => null)) as { data: T; meta?: M } | ApiError | null;

  if (res.ok && body && typeof body === 'object' && 'data' in body) {
    return { data: body.data, meta: body.meta, status: res.status };
  }
  if (body && typeof body === 'object' && 'error' in body && body.error) {
    throw new ApiRequestError(res.status, body.error.code, body.error.message, {
      details: body.error.details,
      retryAfter: parseRetryAfter(res.headers.get('Retry-After')),
    });
  }
  throw new ApiRequestError(
    res.status,
    res.status >= 500 ? 'INTERNAL' : 'NETWORK',
    'Сервер вернул неожиданный ответ',
  );
}

export async function apiGet<T>(path: string): Promise<{ data: T }> {
  const { data } = await apiRequest<T>(path, { auth: false });
  return { data };
}
