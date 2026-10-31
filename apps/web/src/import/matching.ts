import { IMPORT_MATCH_MAX_ITEMS } from '@volna/shared';
import type { ImportItem, ImportMatchResult, TrackDto } from '@volna/shared';
import { errorMessage } from '../api/errors';
import { ApiRequestError } from '../api/requestError';

/** Результат подбора одной позиции исходного списка (index - в исходном списке, а не в пачке). */
export interface MatchedEntry extends ImportMatchResult {
  item: ImportItem;
}

export type MatchBatchFn = (
  items: ImportItem[],
  lookupExternal: boolean,
  signal?: AbortSignal,
) => Promise<{ results: ImportMatchResult[] }>;

export interface MatchProgress {
  done: number;
  total: number;
}

export interface MatchOptions {
  /** Искать недостающее во внешнем каталоге (Audius). */
  lookupExternal: boolean;
  signal?: AbortSignal;
  onProgress?: (p: MatchProgress) => void;
  /** Лимит 429: сколько секунд ждём перед повтором (0 - ожидание закончилось). */
  onWait?: (secondsLeft: number) => void;
  batchSize?: number;
  /** Для тестов: подмена ожидания (по умолчанию setTimeout). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  maxRetries?: number;
}

const DEFAULT_WAIT_S = 60;
const MAX_WAIT_S = 120;

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Подбор по всему списку пачками по 500 последовательно. На 429 ждёт Retry-After (с отсчётом через onWait)
 * и повторяет ту же пачку; остальные ошибки пробрасываются. Индексы приводятся к исходному списку.
 */
export async function matchAll(
  items: ImportItem[],
  matchBatch: MatchBatchFn,
  opts: MatchOptions,
): Promise<MatchedEntry[]> {
  const size = Math.min(opts.batchSize ?? IMPORT_MATCH_MAX_ITEMS, IMPORT_MATCH_MAX_ITEMS);
  const sleep = opts.sleep ?? defaultSleep;
  const maxRetries = opts.maxRetries ?? 3;
  const out: MatchedEntry[] = [];
  opts.onProgress?.({ done: 0, total: items.length });

  for (let start = 0; start < items.length; start += size) {
    const batch = items.slice(start, start + size);
    let attempt = 0;
    for (;;) {
      try {
        const { results } = await matchBatch(batch, opts.lookupExternal, opts.signal);
        for (const r of results) {
          const item = items[start + r.index];
          if (item) out.push({ ...r, index: start + r.index, item });
        }
        break;
      } catch (e) {
        if (!(e instanceof ApiRequestError) || e.status !== 429 || attempt >= maxRetries) throw e;
        attempt += 1;
        const seconds = Math.min(e.retryAfter ?? DEFAULT_WAIT_S, MAX_WAIT_S);
        for (let left = seconds; left > 0; left--) {
          opts.onWait?.(left);
          await sleep(1000, opts.signal);
        }
        opts.onWait?.(0);
      }
    }
    opts.onProgress?.({ done: Math.min(start + size, items.length), total: items.length });
  }
  return out;
}

export interface MatchGroups {
  matched: MatchedEntry[];
  ambiguous: MatchedEntry[];
  missing: MatchedEntry[];
}

export function groupMatches(entries: MatchedEntry[]): MatchGroups {
  const g: MatchGroups = { matched: [], ambiguous: [], missing: [] };
  for (const e of entries) {
    // защита от неполного ответа: matched без трека и ambiguous без кандидатов считаем ненайденными
    if (e.status === 'matched' && e.track) g.matched.push(e);
    else if (e.status === 'ambiguous' && e.candidates && e.candidates.length > 0) g.ambiguous.push(e);
    else g.missing.push(e);
  }
  return g;
}

/** Выбранные id треков для apply: найденные с галочкой и выбранные кандидаты; дубли убираются, порядок сохраняется. */
export function collectTrackIds(
  entries: MatchedEntry[],
  checked: ReadonlySet<number>,
  picks: Readonly<Record<number, number | null>>,
): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const e of [...entries].sort((a, b) => a.index - b.index)) {
    let track: TrackDto | undefined;
    if (e.status === 'matched' && e.track && checked.has(e.index)) track = e.track;
    else if (e.status === 'ambiguous') {
      const pick = picks[e.index];
      if (pick != null) track = e.candidates?.find((c) => c.id === pick);
    }
    if (track && !seen.has(track.id)) {
      seen.add(track.id);
      ids.push(track.id);
    }
  }
  return ids;
}

/** Сообщение об ошибке этапа переноса. */
export function importErrorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    switch (error.code) {
      case 'RATE_LIMITED':
        return error.retryAfter
          ? `Слишком много запросов. Повторите через ${error.retryAfter} с`
          : 'Слишком много запросов. Повторите через минуту';
      case 'SOURCE_UNSUPPORTED':
        return 'Эта площадка не поддерживается по ссылке. Скопируйте список текстом или выгрузите CSV через TuneMyMusic';
      case 'SOURCE_NOT_CONFIGURED':
        return 'Ссылки Spotify пока не подключены. Выгрузите плейлист в CSV через Exportify и загрузите файл';
      case 'SOURCE_NOT_FOUND':
        return 'Плейлист не найден или закрыт. Проверьте ссылку и доступ к плейлисту';
      case 'SOURCE_UNAVAILABLE':
        return 'Площадка сейчас недоступна. Попробуйте позже';
      case 'VALIDATION_ERROR':
        return error.details[0]?.message ?? errorMessage(error);
    }
  }
  return errorMessage(error);
}
