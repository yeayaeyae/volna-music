import { describe, expect, it } from 'vitest';
import {
  isLrcFile,
  lyricsFromTags,
  lyricsPairKey,
  parseStoredLyrics,
  readLrcFile,
  splitLyricsFiles,
} from './lyrics';

describe('привязка .lrc к треку по имени', () => {
  it('ключ не зависит от расширения, регистра и юникод-формы', () => {
    expect(lyricsPairKey('Берёзовый сок.mp3')).toBe(lyricsPairKey('берёзовый сок.LRC'));
    const decomposed = "e" + String.fromCharCode(0x308); // e + диереза = ë
    expect(lyricsPairKey(decomposed + ".mp3")).toBe(lyricsPairKey(String.fromCharCode(0xeb) + ".lrc"));
    expect(lyricsPairKey('a.b.flac')).toBe('a.b');
  });
  it('делит файлы на .lrc и остальные', () => {
    const { lrc, rest } = splitLyricsFiles([{ name: 'a.mp3' }, { name: 'a.LRC' }, { name: 'b.txt' }]);
    expect(lrc.map((f) => f.name)).toEqual(['a.LRC']);
    expect(rest).toHaveLength(2);
    expect(isLrcFile({ name: 'x.lrc' })).toBe(true);
    expect(isLrcFile({ name: 'lrc' })).toBe(false);
  });
});

describe('разбор .lrc локального трека (parseLyrics)', () => {
  it('Enhanced LRC: строки и слова', async () => {
    const file = new File(['[00:01.00]<00:01.00>Ветер <00:02.00>снег\n[00:05.00]'], 's.lrc');
    const stored = await readLrcFile(file);
    expect(stored?.source).toBe('lrc');
    const parsed = parseStoredLyrics(stored);
    expect(parsed?.format).toBe('lrc');
    expect(parsed?.lines[0]).toMatchObject({ startMs: 1000, text: 'Ветер снег' });
    expect(parsed?.lines[0]?.words).toHaveLength(2);
  });
  it('текст без таймкодов становится plain', () => {
    const parsed = parseStoredLyrics({ raw: 'Раз\nДва', source: 'lrc' });
    expect(parsed?.format).toBe('plain');
  });
  it('пустой и слишком большой файл - нет текста', async () => {
    expect(await readLrcFile(new File([''], 'e.lrc'))).toBeNull();
    expect(await readLrcFile(new File(['[00:01.00]'], 'm.lrc'))).toBeNull();
    expect(parseStoredLyrics(undefined)).toBeNull();
  });
});

describe('текст из тегов (music-metadata)', () => {
  it('USLT: несинхронный текст', () => {
    expect(lyricsFromTags([{ text: ' Раз\nДва ', syncText: [] }])).toBe('Раз\nДва');
  });
  it('SYLT в миллисекундах превращается в LRC', () => {
    const raw = lyricsFromTags([
      {
        text: 'plain',
        timeStampFormat: 2,
        syncText: [
          { text: 'Раз', timestamp: 1500 },
          { text: 'Два', timestamp: 65_250 },
        ],
      },
    ]);
    expect(raw).toBe('[00:01.50]Раз\n[01:05.25]Два');
    expect(parseStoredLyrics({ raw: raw!, source: 'tag' })?.lines[1]?.startMs).toBe(65_250);
  });
  it('SYLT в кадрах MPEG не используется, берётся USLT', () => {
    expect(
      lyricsFromTags([
        { text: 'plain', timeStampFormat: 1, syncText: [{ text: 'x', timestamp: 3 }] },
      ]),
    ).toBe('plain');
  });
  it('старый формат (массив строк) и пустые теги', () => {
    expect(lyricsFromTags(['Строка'])).toBe('Строка');
    expect(lyricsFromTags([])).toBeUndefined();
    expect(lyricsFromTags(undefined)).toBeUndefined();
    expect(lyricsFromTags([{ text: '   ' }])).toBeUndefined();
  });
});
