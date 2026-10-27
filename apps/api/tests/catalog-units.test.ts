import { describe, expect, it } from 'vitest';
import { idSchema, searchQuerySchema, tracksQuerySchema, displayNameSchema } from '@volna/shared';
import { coverUrl, streamUrl } from '../src/lib/urls.js';
import { transliterateCyrillic } from '../src/lib/translit.js';

describe('coverUrl / streamUrl', () => {
  it('cover_key -> /media/covers/<key>', () => {
    expect(coverUrl('abc.jpg')).toBe('/media/covers/abc.jpg');
    expect(coverUrl('jamendo/4/cover.jpg')).toBe('/media/covers/jamendo/4/cover.jpg');
  });

  it('пустой ключ - null', () => {
    expect(coverUrl(null)).toBeNull();
    expect(coverUrl(undefined)).toBeNull();
    expect(coverUrl('')).toBeNull();
    expect(coverUrl('//')).toBeNull();
  });

  it('сегменты кодируются, слэши сохраняются, обход каталога невозможен', () => {
    expect(coverUrl('a b/ё?#.jpg')).toBe('/media/covers/a%20b/%D1%91%3F%23.jpg');
    expect(coverUrl('/leading//double/')).toBe('/media/covers/leading/double');
  });

  it('streamUrl', () => {
    expect(streamUrl(7)).toBe('/api/tracks/7/stream');
  });
});

describe('transliterateCyrillic', () => {
  it('кириллица -> латиница в нижнем регистре', () => {
    expect(transliterateCyrillic('Нирвана')).toBe('nirvana');
    expect(transliterateCyrillic('Мумий Тролль')).toBe('mumiy troll');
    expect(transliterateCyrillic('Щётка')).toBe('schetka');
  });

  it('без кириллицы - null', () => {
    expect(transliterateCyrillic('nirvana')).toBeNull();
    expect(transliterateCyrillic('123 !?')).toBeNull();
  });

  it('смешанный текст: латиница сохраняется', () => {
    expect(transliterateCyrillic('Кино 2')).toBe('kino 2');
  });
});

describe('схемы query каталога (shared)', () => {
  it('значения по умолчанию', () => {
    expect(tracksQuerySchema.parse({})).toEqual({ page: 1, limit: 20, sort: 'new' });
  });

  it('строковые числа приводятся, границы проверяются', () => {
    expect(tracksQuerySchema.parse({ page: '2', limit: '50' })).toMatchObject({
      page: 2,
      limit: 50,
    });
    expect(tracksQuerySchema.safeParse({ limit: '51' }).success).toBe(false);
    expect(tracksQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(tracksQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(tracksQuerySchema.safeParse({ page: '1.5' }).success).toBe(false);
  });

  it('idSchema: только положительные целые в пределах INTEGER', () => {
    expect(idSchema.parse('42')).toBe(42);
    expect(idSchema.parse('2147483647')).toBe(2147483647);
    for (const bad of ['0', '-1', '2147483648', '1e3', ' 5', '5 ', '', 'abc', '0x1']) {
      expect(idSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('search: trim, длина 1..100, type -> уникальный массив', () => {
    expect(searchQuerySchema.parse({ q: '  привет ' })).toMatchObject({ q: 'привет', limit: 10 });
    expect(searchQuerySchema.parse({ q: 'x', type: 'track,album,track' }).type).toEqual([
      'track',
      'album',
    ]);
    expect(searchQuerySchema.parse({ q: 'x', type: ['artist', 'track'] }).type).toEqual([
      'artist',
      'track',
    ]);
    expect(searchQuerySchema.safeParse({ q: '   ' }).success).toBe(false);
    expect(searchQuerySchema.safeParse({}).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'я'.repeat(101) }).success).toBe(false);
    expect(searchQuerySchema.safeParse({ q: 'x', type: 'playlist' }).success).toBe(false);
  });
});

describe('DEFECT-08: displayName из комбинирующих знаков', () => {
  it('одиночные селектор варианта и CGJ отклоняются', () => {
    for (const bad of ['️', '͏', '‍️', '︀', '́', '️️']) {
      expect(displayNameSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('эмодзи с селектором и буква с акцентом проходят', () => {
    for (const ok of ['❤️', 'á', 'ábc', '❤️️']) {
      expect(displayNameSchema.safeParse(ok).success, JSON.stringify(ok)).toBe(true);
    }
  });
});
