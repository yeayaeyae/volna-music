import { describe, expect, it } from 'vitest';
import {
  IMPORT_MAX_ITEMS,
  detectCsvDelimiter,
  parseCsvRecords,
  parseImportCsv,
  parseImportText,
} from '@volna/shared';

/** Чистые парсеры переноса музыки (packages/shared/src/import.ts): без БД и сети. */

const pairs = (content: string) =>
  parseImportText(content).items.map((i) => `${i.artist} | ${i.title}`);

describe('parseImportText', () => {
  it('разбирает «Артист - Трек» и «Артист — Трек»', () => {
    expect(
      pairs('Земфира - Хочешь?\nНаутилус Помпилиус — Скованные одной цепью\nBlur – Song 2'),
    ).toEqual(['Земфира | Хочешь?', 'Наутилус Помпилиус | Скованные одной цепью', 'Blur | Song 2']);
  });

  it('не угадывает порядок «Трек — Артист»: первая часть всегда артист', () => {
    expect(pairs('Хочешь? - Земфира')).toEqual(['Хочешь? | Земфира']);
  });

  it('делит по первому разделителю, дефис без пробелов остаётся в имени', () => {
    expect(pairs('Jay-Z - 99 Problems - Remix\nblink-182 - All The Small Things')).toEqual([
      'Jay-Z | 99 Problems - Remix',
      'blink-182 | All The Small Things',
    ]);
  });

  it.each([
    ['1. Artist - Title', 'Artist | Title'],
    ['01) Artist - Title', 'Artist | Title'],
    ['(3) Artist - Title', 'Artist | Title'],
    ['#4 Artist - Title', 'Artist | Title'],
    ['5 - Artist - Title', 'Artist | Title'],
    ['12: Artist - Title', 'Artist | Title'],
  ])('убирает нумерацию: %s', (line, expected) => {
    expect(pairs(line)).toEqual([expected]);
  });

  it('не принимает начало названия артиста за нумерацию', () => {
    expect(pairs('2Pac - Dear Mama\n50 Cent - In Da Club\n21 Savage - a lot')).toEqual([
      '2Pac | Dear Mama',
      '50 Cent | In Da Club',
      '21 Savage | a lot',
    ]);
  });

  it.each([
    ['Artist - Title 3:45', 'Artist | Title'],
    ['Artist - Title (3:45)', 'Artist | Title'],
    ['Artist - Title [1:02:03]', 'Artist | Title'],
    ['Artist - Title - 4:10', 'Artist | Title'],
  ])('убирает длительность в конце: %s', (line, expected) => {
    expect(pairs(line)).toEqual([expected]);
  });

  it('сохраняет feat. и схлопывает лишние пробелы', () => {
    expect(pairs('  Artist   feat.  Guest  -   Title   (feat.   X)  ')).toEqual([
      'Artist feat. Guest | Title (feat. X)',
    ]);
  });

  it('понимает BOM, CRLF, CR и табуляцию', () => {
    expect(pairs('﻿A - T1\r\nB - T2\rC\tT3')).toEqual(['A | T1', 'B | T2', 'C | T3']);
  });

  it('снимает кавычки вокруг названия', () => {
    expect(pairs('Artist - «Title»\nArtist2 - "Title2"')).toEqual([
      'Artist | Title',
      'Artist2 | Title2',
    ]);
  });

  it('пропускает пустые и мусорные строки и считает пропущенные', () => {
    const result = parseImportText(
      [
        '',
        '   ',
        'просто текст без разделителя',
        '---',
        '- - -',
        'https://example.com/x - y',
        'A - B',
      ].join('\n'),
    );
    expect(result.items).toEqual([{ artist: 'A', title: 'B' }]);
    expect(result.skipped).toBe(4);
    expect(result.truncated).toBe(false);
  });

  it('пропускает слишком длинные строки', () => {
    const long = `${'a'.repeat(300)} - ${'b'.repeat(300)}`;
    expect(parseImportText(`${long}\nA - B`).items).toHaveLength(1);
  });

  it('обрезает до 2000 позиций и ставит truncated', () => {
    const content = Array.from({ length: IMPORT_MAX_ITEMS + 5 }, (_, i) => `A${i} - T${i}`).join(
      '\n',
    );
    const result = parseImportText(content);
    expect(result.items).toHaveLength(IMPORT_MAX_ITEMS);
    expect(result.truncated).toBe(true);
  });
});

describe('parseImportCsv', () => {
  it('Exportify/Spotify: Track Name, Artist Name(s), Album Name', () => {
    const csv = [
      'Track URI,Track Name,Album Name,Artist Name(s),Release Date,Duration (ms)',
      '"spotify:track:1","Song, The","Album One","Artist A;Artist B",2020-01-01,200000',
      'spotify:track:2,Another,Album Two,Solo,2019-05-05,180000',
    ].join('\n');
    expect(parseImportCsv(csv).items).toEqual([
      { artist: 'Artist A, Artist B', title: 'Song, The', album: 'Album One' },
      { artist: 'Solo', title: 'Another', album: 'Album Two' },
    ]);
  });

  it('Exportify: Album Artist Name(s) не принимается за артиста трека', () => {
    const csv = 'Track Name,Album Artist Name(s),Artist Name(s)\nT,Wrong,Right';
    expect(parseImportCsv(csv).items).toEqual([{ artist: 'Right', title: 'T' }]);
  });

  it('TuneMyMusic: Track name, Artist name, Album', () => {
    const csv = 'Track name,Artist name,Album,Playlist name\nHey,Band,LP,Mix';
    expect(parseImportCsv(csv).items).toEqual([{ artist: 'Band', title: 'Hey', album: 'LP' }]);
  });

  it('Soundiiz: title, artist, album (разделитель «;»)', () => {
    const csv = 'title;artist;album;isrc\nHey;Band;LP;X1';
    expect(parseImportCsv(csv).items).toEqual([{ artist: 'Band', title: 'Hey', album: 'LP' }]);
  });

  it('русские заголовки и табуляция', () => {
    const csv = 'Исполнитель\tНазвание\tАльбом\nЗемфира\tХочешь?\tВендетта';
    expect(parseImportCsv(csv).items).toEqual([
      { artist: 'Земфира', title: 'Хочешь?', album: 'Вендетта' },
    ]);
  });

  it('BOM, CRLF и кавычки с переводом строки внутри поля', () => {
    const csv = '﻿Title,Artist\r\n"Line1\nLine2","A ""Q"" B"\r\n';
    expect(parseImportCsv(csv).items).toEqual([{ artist: 'A "Q" B', title: 'Line1 Line2' }]);
  });

  it('пропускает строки без названия или артиста, пустые не считает', () => {
    const csv = 'Title,Artist\nOk,Fine\n,Nobody\nNoArtist,\n\n,,';
    const result = parseImportCsv(csv);
    expect(result.items).toEqual([{ artist: 'Fine', title: 'Ok' }]);
    expect(result.skipped).toBe(2);
  });

  it('без распознаваемых заголовков - problem no_header', () => {
    expect(parseImportCsv('a,b,c\n1,2,3').problem).toBe('no_header');
    expect(parseImportCsv('').problem).toBe('no_header');
  });

  it('обрезает до 2000 позиций', () => {
    const rows = Array.from({ length: IMPORT_MAX_ITEMS + 3 }, (_, i) => `T${i},A${i}`);
    const result = parseImportCsv(['Title,Artist', ...rows].join('\n'));
    expect(result.items).toHaveLength(IMPORT_MAX_ITEMS);
    expect(result.truncated).toBe(true);
  });
});

describe('CSV: служебные функции', () => {
  it('detectCsvDelimiter игнорирует разделители внутри кавычек', () => {
    expect(detectCsvDelimiter('"a;b;c",d,e\n')).toBe(',');
    expect(detectCsvDelimiter('a;b;c\n')).toBe(';');
    expect(detectCsvDelimiter('a\tb\n')).toBe('\t');
    expect(detectCsvDelimiter('a|b|c\n')).toBe('|');
    expect(detectCsvDelimiter('abc\n')).toBe(',');
  });

  it('parseCsvRecords: удвоенные кавычки и пустые хвосты', () => {
    expect(parseCsvRecords('a,"b ""c""",\n1,2,3', ',')).toEqual([
      ['a', 'b "c"', ''],
      ['1', '2', '3'],
    ]);
  });
});
