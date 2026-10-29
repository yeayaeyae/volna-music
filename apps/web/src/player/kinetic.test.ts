import type { LyricsLine } from '@volna/shared';
import { describe, expect, it } from 'vitest';
import { chunkFill, swipeSeekTarget, titleChunks, trackInitials, withWordTimings } from './kinetic';

describe('titleChunks', () => {
  it('короткие слова идут целиком, в верхнем регистре', () => {
    expect(titleChunks('Low Orbit')).toEqual(['LOW', 'ORBIT']);
  });

  it('длинные слова режутся по 4 буквы', () => {
    expect(titleChunks('Мрачнее нас')).toEqual(['МРАЧ', 'НЕЕ', 'НАС']);
    expect(titleChunks('Золотой')).toEqual(['ЗОЛО', 'ТОЙ']);
  });

  it('хвост короче 3 букв приклеивается к предыдущему куску', () => {
    expect(titleChunks('Невидимка')).toEqual(['НЕВИ', 'ДИМКА']);
    expect(titleChunks('Города')).toEqual(['ГОРОДА']);
  });

  it('целые короткие слова не клеятся друг к другу', () => {
    expect(titleChunks('Let it Go')).toEqual(['LET', 'IT', 'GO']);
  });

  it('не больше 4 строк и пустые части отбрасываются', () => {
    expect(titleChunks('a b c d e f')).toEqual(['A', 'B', 'C', 'D']);
    expect(titleChunks('  много   пробелов  ')).toEqual(['МНОГО', 'ПРОБ', 'ЕЛОВ']);
    expect(titleChunks('')).toEqual([]);
  });
});

describe('chunkFill', () => {
  it('строки заливаются по очереди: width = clamp01(p*N - i)', () => {
    expect(chunkFill(0, 3, 0)).toBe(0);
    expect(chunkFill(0.5, 2, 0)).toBe(1);
    expect(chunkFill(0.5, 2, 1)).toBe(0);
    expect(chunkFill(0.25, 2, 0)).toBeCloseTo(0.5);
    expect(chunkFill(0.75, 2, 1)).toBeCloseTo(0.5);
    expect(chunkFill(1, 3, 2)).toBe(1);
  });

  it('значения вне диапазона обрезаются', () => {
    expect(chunkFill(2, 2, 0)).toBe(1);
    expect(chunkFill(-1, 2, 1)).toBe(0);
  });
});

describe('trackInitials', () => {
  it('две первые буквы слов в верхнем регистре', () => {
    expect(trackInitials('мрачнее нас')).toBe('МН');
    expect(trackInitials('Solo')).toBe('S');
    expect(trackInitials('')).toBe('');
  });
});

describe('withWordTimings', () => {
  const line = (over: Partial<LyricsLine> = {}): LyricsLine => ({
    startMs: 10_000,
    endMs: 20_000,
    text: 'один два три четыре',
    ...over,
  });

  it('без words слова делятся поровну на 85 % длительности строки', () => {
    const r = withWordTimings(line(), null);
    expect(r.words!.map((w) => w.startMs)).toEqual([10_000, 12_125, 14_250, 16_375]);
    expect(r.words!.map((w) => w.text.trim())).toEqual(['один', 'два', 'три', 'четыре']);
    expect(r.endMs).toBe(18_500);
  });

  it('конец берётся из следующей строки, если у строки нет endMs; у последней - 6 с', () => {
    expect(withWordTimings(line({ endMs: null }), 14_000).endMs).toBe(13_400);
    expect(withWordTimings(line({ endMs: null }), null).endMs).toBe(15_100);
  });

  it('пословные тайминги Enhanced LRC не трогаются', () => {
    const l = line({
      words: [
        { startMs: 10_000, text: 'один ' },
        { startMs: 11_000, text: 'два' },
      ],
    });
    expect(withWordTimings(l, 20_000)).toBe(l);
  });

  it('пустая строка (пауза) возвращается как есть', () => {
    const l = line({ text: '' });
    expect(withWordTimings(l, null)).toBe(l);
  });
});

describe('swipeSeekTarget', () => {
  it('ширина экрана соответствует половине трека', () => {
    expect(swipeSeekTarget(50, 200, 400, 200)).toBe(100);
    expect(swipeSeekTarget(50, -200, 400, 200)).toBe(0);
  });

  it('результат остаётся внутри трека', () => {
    expect(swipeSeekTarget(190, 4000, 400, 200)).toBeCloseTo(199.99);
    expect(swipeSeekTarget(5, -4000, 400, 200)).toBe(0);
  });

  it('без длительности или ширины позиция не меняется', () => {
    expect(swipeSeekTarget(5, 100, 0, 200)).toBe(5);
    expect(swipeSeekTarget(5, 100, 400, 0)).toBe(5);
  });
});
