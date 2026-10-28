import { describe, expect, it } from 'vitest';
import { lyricsDtoSchema, parseLrc, parseLyrics, parsePlainLyrics } from '@volna/shared';

describe('parseLrc: таймкоды', () => {
  it('понимает [mm:ss.xx], [mm:ss.xxx], [mm:ss] и считает endMs как начало следующей строки', () => {
    const r = parseLrc('[00:01.50]one\n[00:03.250]two\n[00:05]three');
    expect(r.format).toBe('lrc');
    expect(r.lines).toEqual([
      { startMs: 1500, endMs: 3250, text: 'one' },
      { startMs: 3250, endMs: 5000, text: 'two' },
      { startMs: 5000, endMs: null, text: 'three' },
    ]);
  });

  it('несколько таймкодов на строке дают несколько строк; результат отсортирован', () => {
    const r = parseLrc('[00:20.00]end\n[00:05.00][00:15.00]chorus\n[00:01.00]start');
    expect(r.lines.map((l) => [l.startMs, l.text])).toEqual([
      [1000, 'start'],
      [5000, 'chorus'],
      [15000, 'chorus'],
      [20000, 'end'],
    ]);
    expect(r.lines[1]!.endMs).toBe(15000);
  });

  it('равные времена: endMs берётся от первой строки с большим временем', () => {
    const r = parseLrc('[00:01.00]a\n[00:01.00]b\n[00:02.00]c');
    expect(r.lines.map((l) => l.endMs)).toEqual([2000, 2000, null]);
  });

  it('пустые строки с таймкодом - паузы и закрывают предыдущую строку', () => {
    const r = parseLrc('[00:01.00]hello\n[00:03.00]\n[00:06.00]world\n[00:08.00]');
    expect(r.lines).toEqual([
      { startMs: 1000, endMs: 3000, text: 'hello' },
      { startMs: 3000, endMs: 6000, text: '' },
      { startMs: 6000, endMs: 8000, text: 'world' },
      { startMs: 8000, endMs: null, text: '' },
    ]);
  });

  it('CRLF, BOM и лишние пробелы', () => {
    const r = parseLrc('﻿[00:01.00]  a   b  \r\n[00:02.00]c\r\n');
    expect(r.lines.map((l) => l.text)).toEqual(['a b', 'c']);
  });

  it('минуты больше 59 допустимы, секунды 60 и больше - нет', () => {
    expect(parseLrc('[75:00.00]long').lines[0]!.startMs).toBe(4_500_000);
    expect(parseLrc('[00:75.00]bad\n[00:01.00]ok').lines.map((l) => l.text)).toEqual(['ok']);
  });
});

describe('parseLrc: метатеги и offset', () => {
  it('ar/ti/al/by/length игнорируются, строки без таймкода отбрасываются', () => {
    const r = parseLrc('[ar:Artist]\n[ti:Title]\n[al:Album]\n[by:me]\njust text\n[00:01.00]line');
    expect(r.lines).toEqual([{ startMs: 1000, endMs: null, text: 'line' }]);
  });

  it('[offset:+500] сдвигает текст раньше, [offset:-500] позже, меньше нуля не бывает', () => {
    const early = parseLrc('[offset:+500]\n[00:02.00]a\n[00:00.20]b');
    expect(early.lines.map((l) => l.startMs)).toEqual([0, 1500]);
    expect(parseLrc('[offset:-500]\n[00:02.00]a').lines[0]!.startMs).toBe(2500);
  });

  it('offset применяется и к словам, даже если тег стоит после строк', () => {
    const r = parseLrc('[00:02.00]<00:02.00>a <00:03.00>b\n[offset:1000]');
    expect(r.lines[0]).toMatchObject({
      startMs: 1000,
      words: [
        { startMs: 1000, text: 'a ' },
        { startMs: 2000, text: 'b' },
      ],
    });
  });

  it('битый offset не меняет времена', () => {
    expect(parseLrc('[offset:abc]\n[00:02.00]a').lines[0]!.startMs).toBe(2000);
    expect(parseLrc('[offset:]\n[00:02.00]a').lines[0]!.startMs).toBe(2000);
  });
});

describe('parseLrc: Enhanced LRC (слова)', () => {
  it('разбивает строку на слова, text = склейка слов', () => {
    const r = parseLrc('[00:01.00]<00:01.00>Hello <00:01.50>big <00:02.00>world\n[00:03.00]plain');
    const line = r.lines[0]!;
    expect(line.text).toBe('Hello big world');
    expect(line.words).toEqual([
      { startMs: 1000, text: 'Hello ' },
      { startMs: 1500, text: 'big ' },
      { startMs: 2000, text: 'world' },
    ]);
    expect(line.words!.map((w) => w.text).join('')).toBe(line.text);
    expect(r.lines[1]!.words).toBeUndefined();
  });

  it('слоги без пробела, пробел отдельным сегментом, текст до первой метки', () => {
    const r = parseLrc('[00:01.00]Oh <00:01.20>Hel<00:01.40>lo <00:01.60> <00:01.80>you');
    const line = r.lines[0]!;
    expect(line.text).toBe('Oh Hello you');
    expect(line.words!.map((w) => w.text).join('')).toBe(line.text);
    expect(line.words![0]).toEqual({ startMs: 1000, text: 'Oh ' });
  });

  it('времена слов не убывают и не раньше начала строки', () => {
    const r = parseLrc('[00:05.00]<00:01.00>a <00:09.00>b <00:07.00>c');
    expect(r.lines[0]!.words!.map((w) => w.startMs)).toEqual([5000, 9000, 9000]);
  });

  it('повтор строки с несколькими таймкодами сдвигает слова', () => {
    const r = parseLrc('[00:01.00][00:11.00]<00:01.00>a <00:02.00>b');
    expect(r.lines[1]!.words).toEqual([
      { startMs: 11000, text: 'a ' },
      { startMs: 12000, text: 'b' },
    ]);
  });
});

describe('parseLrc / parseLyrics: plain и мусор', () => {
  it('текст без таймкодов - plain, куплеты разделяются одной пустой строкой', () => {
    const r = parseLrc('\n\nline one\nline two\n\n\n\nline three\n\n');
    expect(r.format).toBe('plain');
    expect(r.lines.map((l) => l.text)).toEqual(['line one', 'line two', '', 'line three']);
    expect(r.lines.every((l) => l.startMs === 0 && l.endMs === null)).toBe(true);
  });

  it('parseLyrics(plain) не ищет таймкоды', () => {
    const r = parseLyrics('[00:01.00]text', 'plain');
    expect(r.format).toBe('plain');
    expect(r.lines[0]!.text).toBe('[00:01.00]text');
    expect(parsePlainLyrics('').lines).toEqual([]);
  });

  it('мусор не роняет парсер', () => {
    const junk = [
      '',
      '   ',
      '[',
      ']]][[[',
      '[00:01.00',
      '[::]',
      '<00:01.00>',
      '[00:01.00]<',
      '[99999:99.99999]x',
      '[offset:1e999]',
      'a'.repeat(100_000),
      '[00:01.00]' + 'z'.repeat(5000),
      Array.from(
        { length: 5000 },
        (_, i) => `[00:${String(i % 60).padStart(2, '0')}.00]l`,
      ).join('\n'),
    ];
    for (const raw of junk) {
      const r = parseLrc(raw);
      expect(['lrc', 'plain']).toContain(r.format);
      expect(r.lines.length).toBeLessThanOrEqual(2000);
      for (const line of r.lines) expect(line.text.length).toBeLessThanOrEqual(500);
    }
    expect(parseLrc(undefined as unknown as string).lines).toEqual([]);
    expect(parseLrc(42 as unknown as string).lines).toEqual([]);
    expect(parseLrc('\u0000\u0001[00:01.00]x\u0007y').lines[0]!.text).toBe('xy');
  });

  it('результат проходит zod-схему контракта', () => {
    const parsed = parseLrc('[00:01.00]<00:01.00>a <00:02.00>b\n[00:03.00]');
    expect(lyricsDtoSchema.safeParse({ ...parsed, source: 'demo', language: 'en' }).success).toBe(
      true,
    );
  });
});
