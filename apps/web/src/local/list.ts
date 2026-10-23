import type { LocalTrackRecord } from './db';
import { UNKNOWN_ARTIST } from './names';

export type SortKey = 'addedAt' | 'title' | 'artist' | 'album' | 'duration';
export type SortDir = 'asc' | 'desc';
export interface SortState {
  key: SortKey;
  dir: SortDir;
}

export const DEFAULT_SORT: SortState = { key: 'addedAt', dir: 'desc' };
const SORT_STORAGE_KEY = 'volna:local-sort';
const SORT_KEYS: SortKey[] = ['addedAt', 'title', 'artist', 'album', 'duration'];

const collator = new Intl.Collator(['ru', 'en'], { sensitivity: 'base', numeric: true });

/** Поиск без учёта регистра по подстроке в названии, исполнителе и альбоме. */
export function filterTracks<T extends Pick<LocalTrackRecord, 'title' | 'artist' | 'album'>>(
  tracks: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLocaleLowerCase('ru');
  if (!q) return [...tracks];
  return tracks.filter((t) =>
    [t.title, t.artist, t.album].some((field) => field.toLocaleLowerCase('ru').includes(q)),
  );
}

/** Пустые значения (нет исполнителя / альбома) всегда в конце списка. */
function isBlank(t: LocalTrackRecord, key: SortKey): boolean {
  if (key === 'artist') return t.artist === UNKNOWN_ARTIST || t.artist === '';
  if (key === 'album') return t.album === '';
  if (key === 'duration') return t.durationSec == null;
  return false;
}

function compareByKey(a: LocalTrackRecord, b: LocalTrackRecord, key: SortKey): number {
  switch (key) {
    case 'title':
      return collator.compare(a.title, b.title);
    case 'artist':
      return collator.compare(a.artist, b.artist);
    case 'album':
      return collator.compare(a.album, b.album);
    case 'duration':
      return (a.durationSec ?? 0) - (b.durationSec ?? 0);
    case 'addedAt':
      return a.addedAt - b.addedAt;
  }
}

export function sortTracks(
  tracks: readonly LocalTrackRecord[],
  sort: SortState,
): LocalTrackRecord[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...tracks].sort((a, b) => {
    const blankA = isBlank(a, sort.key);
    const blankB = isBlank(b, sort.key);
    if (blankA !== blankB) return blankA ? 1 : -1;
    return (
      sign * compareByKey(a, b, sort.key) ||
      collator.compare(a.title, b.title) ||
      a.addedAt - b.addedAt
    );
  });
}

export function loadSort(): SortState {
  try {
    const raw = JSON.parse(
      localStorage.getItem(SORT_STORAGE_KEY) ?? 'null',
    ) as Partial<SortState> | null;
    if (
      raw &&
      SORT_KEYS.includes(raw.key as SortKey) &&
      (raw.dir === 'asc' || raw.dir === 'desc')
    ) {
      return { key: raw.key as SortKey, dir: raw.dir };
    }
  } catch {
    /* повреждённое значение — берём умолчание */
  }
  return DEFAULT_SORT;
}

export function saveSort(sort: SortState): void {
  try {
    localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify(sort));
  } catch {
    /* ignore */
  }
}
