import type { TrackDto } from '@volna/shared';
import { useSyncExternalStore } from 'react';

/** «Недавно слушали» для гостя: последние запущенные треки каталога, только в этом браузере. */
export const RECENT_KEY = 'volna:recent';
export const RECENT_MAX = 8;

let cache: TrackDto[] | null = null;
const listeners = new Set<() => void>();

function isTrack(v: unknown): v is TrackDto {
  if (typeof v !== 'object' || v === null) return false;
  const t = v as Partial<TrackDto>;
  return typeof t.id === 'number' && typeof t.title === 'string' && Array.isArray(t.artists);
}

function load(): TrackDto[] {
  if (cache) return cache;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    cache = Array.isArray(raw) ? raw.filter(isTrack).slice(0, RECENT_MAX) : [];
  } catch {
    cache = [];
  }
  return cache;
}

export function getRecent(): TrackDto[] {
  return load();
}

/** Запоминает трек первым в списке (повтор поднимается наверх). Ошибки хранилища не мешают. */
export function rememberRecent(track: TrackDto): void {
  cache = [track, ...load().filter((t) => t.id !== track.id)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(cache));
  } catch {
    /* хранилище недоступно или переполнено: список живёт до перезагрузки */
  }
  listeners.forEach((l) => l());
}

export function clearRecentCache(): void {
  cache = null;
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useRecent(): TrackDto[] {
  return useSyncExternalStore(subscribe, getRecent, getRecent);
}
