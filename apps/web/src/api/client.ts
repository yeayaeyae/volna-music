import type { ApiError, ApiSuccess } from '@volna/shared';

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function apiGet<T>(path: string): Promise<ApiSuccess<T>> {
  const res = await fetch(`/api${path}`, { credentials: 'include' });
  const body = (await res.json().catch(() => null)) as ApiSuccess<T> | ApiError | null;

  if (body && 'data' in body) return body;
  if (body && 'error' in body)
    throw new ApiRequestError(res.status, body.error.code, body.error.message);
  throw new ApiRequestError(res.status, 'NETWORK', 'Сервер недоступен');
}
