import type { LyricsLine } from '@volna/shared';
import { describe, expect, it } from 'vitest';
import {
  findLineIndex,
  findWordIndex,
  isShortPause,
  LAST_WORD_FALLBACK_MS,
  locate,
  wordProgress,
} from './timing';

const lines: LyricsLine[] = [
  {
    startMs: 1000,
    endMs: 5000,
    text: 'Ветер уносит снег',
    words: [
      { startMs: 1000, text: 'Ветер ' },
      { startMs: 2000, text: 'уносит ' },
      { startMs: 4000, text: 'снег' },
    ],
  },
  { startMs: 5000, endMs: 5400, text: '' },
  { startMs: 5400, endMs: null, text: 'Конец' },
];

describe('findLineIndex', () => {
  it('до первой строки - -1', () => {
    expect(findLineIndex(lines, 0)).toBe(-1);
    expect(findLineIndex(lines, 999)).toBe(-1);
  });
  it('граница включена: на startMs уже новая строка', () => {
    expect(findLineIndex(lines, 1000)).toBe(0);
    expect(findLineIndex(lines, 4999)).toBe(0);
    expect(findLineIndex(lines, 5000)).toBe(1);
  });
  it('последняя строка остаётся текущей до конца трека', () => {
    expect(findLineIndex(lines, 999_999)).toBe(2);
  });
  it('упреждение подсвечивает строку чуть раньше', () => {
    expect(findLineIndex(lines, 4950, 80)).toBe(1);
  });
  it('пустой список', () => {
    expect(findLineIndex([], 1000)).toBe(-1);
  });
});

describe('findWordIndex / wordProgress', () => {
  const line = lines[0]!;
  it('слово по времени', () => {
    expect(findWordIndex(line.words!, 500)).toBe(-1);
    expect(findWordIndex(line.words!, 2500)).toBe(1);
    expect(findWordIndex(line.words!, 4000)).toBe(2);
  });
  it('прогресс = (t - start) / (next.start - start)', () => {
    expect(wordProgress(line, 0, 1500)).toBeCloseTo(0.5);
    expect(wordProgress(line, 1, 2500)).toBeCloseTo(0.25);
  });
  it('последнее слово заливается до endMs строки', () => {
    expect(wordProgress(line, 2, 4500)).toBeCloseTo(0.5);
  });
  it('без endMs - запасная длительность, результат в [0, 1]', () => {
    const last: LyricsLine = { startMs: 0, endMs: null, text: 'a', words: [{ startMs: 0, text: 'a' }] };
    expect(wordProgress(last, 0, LAST_WORD_FALLBACK_MS / 2)).toBeCloseTo(0.5);
    expect(wordProgress(last, 0, 10 * LAST_WORD_FALLBACK_MS)).toBe(1);
    expect(wordProgress(last, 0, -5)).toBe(0);
  });
});

describe('locate', () => {
  it('строка, слово и прогресс вместе', () => {
    expect(locate(lines, 1500)).toEqual({ line: 0, word: 0, progress: 0.5 });
  });
  it('у строки без слов слова нет', () => {
    expect(locate(lines, 6000)).toEqual({ line: 2, word: -1, progress: 0 });
  });
  it('до начала пения строки прогресс 0', () => {
    const early = locate(lines, 960, 80);
    expect(early).toEqual({ line: 0, word: -1, progress: 0 });
  });
});

describe('isShortPause', () => {
  it('короткая пауза не вызывает прокрутку', () => {
    expect(isShortPause(lines[1]!)).toBe(true);
    expect(isShortPause({ startMs: 0, endMs: 9000, text: '' })).toBe(false);
    expect(isShortPause(lines[0]!)).toBe(false);
  });
});
