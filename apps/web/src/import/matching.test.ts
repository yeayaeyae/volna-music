import type { ImportItem, ImportMatchResult } from '@volna/shared';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/requestError';
import { makeTrackDto } from '../test/helpers';
import {
  collectTrackIds,
  groupMatches,
  importErrorMessage,
  matchAll,
  type MatchedEntry,
} from './matching';

const items = (n: number): ImportItem[] =>
  Array.from({ length: n }, (_, i) => ({ artist: `A${i}`, title: `T${i}` }));

/** Сервер-заглушка: позиции с чётным номером найдены, остальные нет. */
const echoBatch = (calls: number[]) => async (batch: ImportItem[]) => {
  calls.push(batch.length);
  const results: ImportMatchResult[] = batch.map((it, index) => {
    const n = Number(it.title.slice(1));
    return {
      index,
      status: n % 2 === 0 ? 'matched' : 'missing',
      score: 1,
      ...(n % 2 === 0 && { track: makeTrackDto(n + 1) }),
    };
  });
  return { results };
};

describe('matchAll', () => {
  it('1200 позиций уходят пачками 500/500/200 последовательно, индексы глобальные, прогресс растёт', async () => {
    const calls: number[] = [];
    const progress: number[] = [];
    const out = await matchAll(items(1200), echoBatch(calls), {
      lookupExternal: true,
      onProgress: (p) => progress.push(p.done),
    });
    expect(calls).toEqual([500, 500, 200]);
    expect(out).toHaveLength(1200);
    expect(out[700]).toMatchObject({ index: 700, item: { artist: 'A700' } });
    expect(progress).toEqual([0, 500, 1000, 1200]);
  });

  it('429: ждёт Retry-After, показывает отсчёт и повторяет ту же пачку', async () => {
    let attempts = 0;
    const waits: number[] = [];
    const sleep = vi.fn(async () => undefined);
    const batch = async (b: ImportItem[]) => {
      attempts += 1;
      if (attempts === 1) {
        throw new ApiRequestError(429, 'RATE_LIMITED', 'Много', { retryAfter: 3 });
      }
      return echoBatch([])(b);
    };
    const out = await matchAll(items(2), batch, {
      lookupExternal: false,
      onWait: (s) => waits.push(s),
      sleep,
    });
    expect(attempts).toBe(2);
    expect(sleep).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([3, 2, 1, 0]);
    expect(out).toHaveLength(2);
  });

  it('постоянный 429 после повторов и прочие ошибки пробрасываются', async () => {
    const sleep = async () => undefined;
    const always429 = async () => {
      throw new ApiRequestError(429, 'RATE_LIMITED', 'Много', { retryAfter: 1 });
    };
    await expect(
      matchAll(items(1), always429, { lookupExternal: false, sleep, maxRetries: 2 }),
    ).rejects.toMatchObject({ status: 429 });
    const boom = async () => {
      throw new ApiRequestError(502, 'SOURCE_UNAVAILABLE', 'x');
    };
    await expect(matchAll(items(1), boom, { lookupExternal: false, sleep })).rejects.toMatchObject({
      status: 502,
    });
  });
});

describe('группировка и выбор', () => {
  const t = (id: number) => makeTrackDto(id);
  const entry = (index: number, over: Partial<MatchedEntry>): MatchedEntry => ({
    index,
    status: 'missing',
    score: 0,
    item: { artist: 'A', title: `T${index}` },
    ...over,
  });
  const entries: MatchedEntry[] = [
    entry(0, { status: 'matched', track: t(10) }),
    entry(1, { status: 'ambiguous', candidates: [t(11), t(12)] }),
    entry(2, {}),
    entry(3, { status: 'matched', track: t(10) }),
    entry(4, { status: 'matched' }), // без трека: считается ненайденным
  ];

  it('три группы; неполные ответы уходят в «не найдено»', () => {
    const g = groupMatches(entries);
    expect(g.matched.map((e) => e.index)).toEqual([0, 3]);
    expect(g.ambiguous.map((e) => e.index)).toEqual([1]);
    expect(g.missing.map((e) => e.index)).toEqual([2, 4]);
  });

  it('collectTrackIds: галочки, выбранные кандидаты, без дублей', () => {
    expect(collectTrackIds(entries, new Set([0, 3]), { 1: 12 })).toEqual([10, 12]);
    expect(collectTrackIds(entries, new Set([3]), { 1: null })).toEqual([10]);
    expect(collectTrackIds(entries, new Set(), {})).toEqual([]);
  });
});

describe('importErrorMessage', () => {
  it('понятные тексты по кодам', () => {
    const msg = (e: ApiRequestError) => importErrorMessage(e);
    expect(msg(new ApiRequestError(429, 'RATE_LIMITED', 'x', { retryAfter: 42 }))).toMatch(/42 с/);
    expect(msg(new ApiRequestError(422, 'SOURCE_NOT_FOUND', 'x'))).toMatch(/не найден/);
    expect(msg(new ApiRequestError(422, 'SOURCE_NOT_CONFIGURED', 'x'))).toMatch(/Exportify/);
    expect(msg(new ApiRequestError(502, 'SOURCE_UNAVAILABLE', 'x'))).toMatch(/недоступна/);
  });
});
