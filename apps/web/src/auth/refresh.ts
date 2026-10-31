import { AUTH_ERROR_CODES } from '@volna/shared';
import { messageForCode } from '../api/errors';
import { queryClient } from '../queryClient';
import { pushToast } from '../toast/toastStore';
import { isAuthResponse, useAuthStore } from './authStore';
import { broadcastAuth } from './channel';
import { forgetSession } from './sessionHint';

/**
 * ok     — получен новый access (или его уже обновила другая вкладка);
 * denied — сервер ответил 401/403: сессии нет, состояние очищено;
 * failed — сеть, 429 или 5xx: сессия могла остаться жива, состояние не трогаем.
 */
export type RefreshOutcome = 'ok' | 'denied' | 'failed';

export const REFRESH_LOCK_NAME = 'volna-refresh';

let inflight: Promise<RefreshOutcome> | null = null;

/** Выход без запроса к серверу: refresh не прошёл или вышли в другой вкладке. */
export function dropSession(
  opts: { broadcast: boolean; reason?: string | undefined } = { broadcast: true },
) {
  forgetSession();
  const store = useAuthStore.getState();
  const wasAuthed = store.status === 'authed';
  store.clear();
  if (!wasAuthed) return;
  queryClient.clear();
  if (opts.broadcast) broadcastAuth({ type: 'logout' });
  if (opts.reason !== undefined) {
    pushToast(messageForCode(opts.reason) ?? 'Сессия истекла. Войдите снова', 'error');
  }
}

async function requestRefresh(): Promise<RefreshOutcome> {
  let res: Response;
  try {
    res = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
  } catch {
    return 'failed';
  }

  if (res.ok) {
    const body = (await res.json().catch(() => null)) as { data?: unknown } | null;
    if (!body || !isAuthResponse(body.data)) return 'failed';
    useAuthStore.getState().setSession(body.data);
    broadcastAuth({ type: 'session', auth: body.data });
    return 'ok';
  }

  if (res.status === 401 || res.status === 403) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
    const code = body?.error?.code ?? AUTH_ERROR_CODES.REFRESH_INVALID;
    dropSession({ broadcast: true, reason: code });
    return 'denied';
  }
  return 'failed';
}

async function refreshWithLock(): Promise<RefreshOutcome> {
  const tokenBefore = useAuthStore.getState().accessToken;

  const work = async (): Promise<RefreshOutcome> => {
    // пока ждали блокировку, другая вкладка могла обновить токен и разослать его по volna-auth
    const current = useAuthStore.getState().accessToken;
    if (tokenBefore && current && current !== tokenBefore) return 'ok';
    return requestRefresh();
  };

  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(REFRESH_LOCK_NAME, work);
  }
  // без Web Locks — только single-flight внутри вкладки
  return work();
}

/**
 * Обновление сессии (POST /api/auth/refresh). Single-flight: все параллельные вызовы
 * в этой вкладке получают один и тот же запрос; между вкладками — Web Locks `volna-refresh`.
 * Ротация refresh на сервере делает повторное использование токена опасным, поэтому
 * два запроса с одним cookie не должны уходить одновременно.
 */
export function refreshSession(): Promise<RefreshOutcome> {
  if (!inflight) {
    inflight = refreshWithLock().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}
