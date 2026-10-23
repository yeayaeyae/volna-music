import type { HealthStatus } from '@volna/shared';
import { ApiRequestError } from './requestError';

/**
 * GET /api/health. При недоступной БД или хранилище API отвечает 503, но с телом
 * `{ data: { status: 'degraded', db, storage } }` — это не «API недоступен», а состояние сервисов.
 * Ошибкой считаются только сетевой сбой и ответ без разбираемого тела.
 */
export async function fetchHealth(): Promise<HealthStatus> {
  let res: Response;
  try {
    res = await fetch('/api/health', { credentials: 'include' });
  } catch {
    throw new ApiRequestError(0, 'NETWORK', 'Сервер недоступен');
  }
  const body = (await res.json().catch(() => null)) as { data?: Partial<HealthStatus> } | null;
  const data = body?.data;
  if (data && (data.status === 'ok' || data.status === 'degraded')) {
    return {
      status: data.status,
      db: data.db === 'up' ? 'up' : 'down',
      storage: data.storage === 'up' ? 'up' : 'down',
      uptimeSec: typeof data.uptimeSec === 'number' ? data.uptimeSec : 0,
    };
  }
  throw new ApiRequestError(res.status, 'NETWORK', 'Сервер вернул неожиданный ответ');
}
