import type { StreamUrlResponse } from '@volna/shared';
import { apiRequest } from '../api/client';
import { useAuthStore } from '../auth/authStore';

/**
 * Ссылка на поток (`GET /tracks/:id/stream-url`) живёт 30 минут. Кэшируем её до `expiresAt - 60 с`:
 * за минуту до конца ссылка считается просроченной, чтобы не стартовать с почти мёртвым токеном.
 * Запрос идёт через apiFetch, поэтому просроченный access обновляется автоматически (refresh).
 */
export const STREAM_URL_SAFETY_MARGIN_MS = 60_000;

interface Entry {
  url: string;
  /** Момент, после которого ссылку нельзя использовать (с учётом запаса), мс. */
  validUntil: number;
}

const cache = new Map<number, Entry>();
const pending = new Map<number, Promise<string>>();

let now = () => Date.now();

/** Для тестов: подмена часов. */
export function setStreamUrlClock(clock: () => number): void {
  now = clock;
}

export function clearStreamUrlCache(): void {
  cache.clear();
  pending.clear();
}

/** Есть ли в кэше действующая ссылка (не просроченная с учётом запаса). */
export function isStreamUrlFresh(trackId: number): boolean {
  const entry = cache.get(trackId);
  return entry !== undefined && entry.validUntil > now();
}

/** Забыть ссылку (например, после ошибки загрузки потока) — следующий getStreamUrl запросит новую. */
export function invalidateStreamUrl(trackId: number): void {
  cache.delete(trackId);
}

/**
 * Ссылка для `audio.src`. Параллельные вызовы для одного трека делят один запрос.
 * Ошибки (401 для гостя, 404, сеть) пробрасываются как ApiRequestError.
 */
export function getStreamUrl(trackId: number): Promise<string> {
  const entry = cache.get(trackId);
  if (entry && entry.validUntil > now()) return Promise.resolve(entry.url);

  const inflight = pending.get(trackId);
  if (inflight) return inflight;

  const request = apiRequest<StreamUrlResponse>(`/tracks/${trackId}/stream-url`)
    .then(({ data }) => {
      const expires = Date.parse(data.expiresAt);
      // без разбираемого expiresAt не кэшируем вовсе: безопаснее лишний запрос, чем мёртвая ссылка
      if (Number.isFinite(expires)) {
        cache.set(trackId, { url: data.url, validUntil: expires - STREAM_URL_SAFETY_MARGIN_MS });
      }
      return data.url;
    })
    .finally(() => pending.delete(trackId));
  pending.set(trackId, request);
  return request;
}

// ссылка привязана к пользователю: при выходе (или смене пользователя) кэш не должен переживать сессию
let cachedUserId: number | null = null;
useAuthStore.subscribe((state) => {
  const userId = state.status === 'authed' ? (state.user?.id ?? null) : null;
  if (userId !== cachedUserId) {
    cachedUserId = userId;
    clearStreamUrlCache();
  }
});
