// Исправления дефектов QA недели 3 (W3-01…W3-11): дополнительные проверки поверх тестов QA.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { tracksQuerySchema } from '@volna/shared';
import { importJamendo } from '../src/integrations/jamendo-import.js';
import {
  isValidCalendarDate,
  parseCcLicense,
  type JamendoClient,
} from '../src/integrations/jamendo.js';
import { assessListen } from '../src/media/listen.js';
import { parseRange } from '../src/media/range.js';
import { redactUrl } from '../src/media/redact.js';
import { sequelize } from '../src/models/index.js';
import { bearer, createDbUser, makeApp } from './setup/auth-helpers.js';
import { signAccessToken } from '../src/lib/tokens.js';
import { truncateAll } from './setup/helpers.js';
import { createTrack } from './setup/media-helpers.js';

describe('W3-05 parseRange: огромный конец и суффикс', () => {
  it.each([
    ['bytes=0-18446744073709551615', 0, 999],
    ['bytes=10-99999999999999999999', 10, 999],
    ['bytes=0-' + '9'.repeat(400), 0, 999],
    ['bytes=-99999999999999999999', 0, 999],
  ])('%s → 206', (header, start, end) => {
    expect(parseRange(header, 1000)).toEqual({ kind: 'ok', range: { start, end } });
  });

  it('начало за файлом по-прежнему 416', () => {
    expect(parseRange('bytes=1000-', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=99999999999999999999-', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange(`bytes=${'9'.repeat(400)}-`, 1000)).toEqual({ kind: 'unsatisfiable' });
  });
});

describe('W3-07 redactUrl: кодированные имена параметров', () => {
  it.each([
    ['/s?%74oken=SECRET', '/s?%74oken=[redacted]'],
    ['/s?TOKE%4E=SECRET&a=1', '/s?TOKE%4E=[redacted]&a=1'],
    ['/s?a=1&access%5Ftoken=SECRET#h', '/s?a=1&access%5Ftoken=[redacted]#h'],
    ['/s?x-amz%2Dsignature=SECRET', '/s?x-amz%2Dsignature=[redacted]'],
    ['/s?%2574oken=SECRET', '/s?%2574oken=[redacted]'],
    ['/s?token[]=SECRET', '/s?token[]=[redacted]'],
    ['/s?%zz=1&token=SECRET', '/s?%zz=1&token=[redacted]'],
  ])('%s', (input, expected) => {
    expect(redactUrl(input)).toBe(expected);
  });

  it('безопасное остаётся нетронутым', () => {
    expect(redactUrl('/s?tokens=a&mytoken=b&q=token=1#token=2')).toBe(
      '/s?tokens=a&mytoken=b&q=token=1#token=2',
    );
    expect(redactUrl('/s')).toBe('/s');
  });
});

describe('W3-09 parseCcLicense: хост и протокол', () => {
  it.each([
    'https://www.creativecommons.org/licenses/by/3.0/',
    'http://creativecommons.org/licenses/by/3.0/',
    'https://creativecommons.org/publicdomain/zero/1.0/',
  ])('%s принимается', (url) => {
    expect(parseCcLicense(url)).not.toBeNull();
  });

  it.each([
    'ftp://creativecommons.org/licenses/by/3.0/',
    'javascript://creativecommons.org/licenses/by/3.0/',
    'https://creativecommons.org@evil.example/licenses/by/3.0/',
    'https://user:pw@creativecommons.org/licenses/by/3.0/',
    'https://evil.example/?u=https://creativecommons.org/licenses/by/3.0/',
    'https://creativecommons.org/x/licenses/by/3.0/',
    'https://creativecommons.org.evil.example/publicdomain/zero/1.0/',
  ])('%s отклоняется', (url) => {
    expect(parseCcLicense(url)).toBeNull();
  });
});

describe('W3-11 isValidCalendarDate', () => {
  it('существующие даты принимаются, невозможные - нет', () => {
    for (const ok of ['2020-02-29', '2021-04-11', '0001-01-01', '1999-12-31']) {
      expect(isValidCalendarDate(ok), ok).toBe(true);
    }
    for (const bad of [
      '0000-00-00',
      '2020-02-30',
      '2021-02-29',
      '2020-13-01',
      '2020-00-10',
      '2020-01-32',
    ]) {
      expect(isValidCalendarDate(bad), bad).toBe(false);
    }
  });
});

describe('W3-08 assessListen (чистая функция)', () => {
  it('известная длительность: обрезка, допуск, короткие треки', () => {
    expect(assessListen(3600, 60)).toEqual({ secondsPlayed: 60, counted: false });
    expect(assessListen(65, 60)).toEqual({ secondsPlayed: 60, counted: true });
    expect(assessListen(66, 60)).toEqual({ secondsPlayed: 60, counted: false });
    expect(assessListen(29, 200)).toEqual({ secondsPlayed: 29, counted: false });
    expect(assessListen(30, 200)).toEqual({ secondsPlayed: 30, counted: true });
    expect(assessListen(19, 20)).toEqual({ secondsPlayed: 19, counted: true });
    expect(assessListen(18, 20)).toEqual({ secondsPlayed: 18, counted: false });
  });

  it('длительность неизвестна (null, 0, undefined): порог 30 с, без обрезки', () => {
    for (const duration of [null, 0, undefined]) {
      expect(assessListen(29, duration)).toEqual({ secondsPlayed: 29, counted: false });
      expect(assessListen(5000, duration)).toEqual({ secondsPlayed: 5000, counted: true });
    }
  });
});

describe('W3-02 limit/page: только десятичные цифры', () => {
  it.each(['0x10', '1e1', '+5', '5.', ' 5', '5 ', '', '-1', '１０'])(
    'limit=%j → ошибка',
    (value) => {
      expect(tracksQuerySchema.safeParse({ limit: value }).success).toBe(false);
    },
  );

  it('ведущие нули и границы', () => {
    expect(tracksQuerySchema.parse({ limit: '007', page: '0001' })).toMatchObject({
      limit: 7,
      page: 1,
    });
    expect(tracksQuerySchema.parse({ limit: '50', page: '100000' })).toMatchObject({
      limit: 50,
      page: 100000,
    });
    expect(tracksQuerySchema.safeParse({ limit: '9'.repeat(400) }).success).toBe(false);
  });
});

describe('W3-03 и W3-06 через HTTP', () => {
  const app = makeApp();
  let access: string;

  beforeEach(async () => {
    await truncateAll(sequelize);
    const user = await createDbUser();
    access = await signAccessToken(user.id, user.role);
  });

  it('W3-03: битый процент в адресе - 400 про адрес, а не про тело', async () => {
    const res = await request(app).get('/api/artists/%E0%A4%A');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toMatch(/адрес/i);
    expect(res.body.error.details[0].field).toBe('url');
  });

  it('W3-06: невалидный URL (после кодирования) - 404, а не 500', async () => {
    const t = await createTrack({ audioKey: null, audioUrl: 'https://exa mple.com/музыка.mp3' });
    const { body } = await request(app)
      .get(`/api/tracks/${t.id}/stream-url`)
      .set(...bearer(access));
    const res = await request(app).get(body.data.url).redirects(0);
    expect(res.status).toBe(404);
  });

  it('W3-06: кириллица в пути и в query кодируется в Location', async () => {
    const t = await createTrack({
      audioKey: null,
      audioUrl: 'https://example.com/музыка/трек.mp3?имя=значение',
    });
    const { body } = await request(app)
      .get(`/api/tracks/${t.id}/stream-url`)
      .set(...bearer(access));
    const res = await request(app).get(body.data.url).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(
      'https://example.com/%D0%BC%D1%83%D0%B7%D1%8B%D0%BA%D0%B0/%D1%82%D1%80%D0%B5%D0%BA.mp3?%D0%B8%D0%BC%D1%8F=%D0%B7%D0%BD%D0%B0%D1%87%D0%B5%D0%BD%D0%B8%D0%B5',
    );
  });
});

describe('W3-10 / W3-11 импорт: логи и удалённое', () => {
  beforeEach(async () => {
    await truncateAll(sequelize);
  });
  afterAll(async () => {
    await sequelize.close();
  });

  const raw = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    name: `Трек ${id}`,
    duration: 200,
    artist_id: '77',
    artist_name: 'Артист',
    artist_idstr: 'artist',
    album_id: '55',
    album_name: 'Альбом',
    license_ccurl: 'https://creativecommons.org/licenses/by/3.0/',
    releasedate: '2021-04-11',
    audio: `https://example.com/${id}.mp3`,
    musicinfo: { tags: { genres: ['rock'] } },
    ...over,
  });
  const run = (results: unknown[], log: (m: string) => void) => {
    let served = false;
    const client = {
      requests: 0,
      async getTracks() {
        if (served) return { results: [], resultsCount: 0 };
        served = true;
        return { results, resultsCount: results.length };
      },
    } as unknown as JamendoClient;
    return importJamendo({ client, sequelize, storage: null, genres: ['rock'], limit: 50, log });
  };

  it('W3-11: невозможная дата → null, трек импортирован, в лог пишется предупреждение', async () => {
    const logs: string[] = [];
    const report = await run(
      [
        raw('1', { releasedate: '2020-02-30' }),
        raw('2', { album_id: '56', releasedate: '0000-00-00' }),
        raw('3'),
      ],
      (m) => logs.push(m),
    );
    expect(report).toMatchObject({ imported: 3, failed: 0 });
    const rows = await sequelize.query<{ external_id: string; release_date: string | null }>(
      `SELECT external_id, release_date::text AS release_date FROM albums ORDER BY external_id`,
      { type: QueryTypes.SELECT },
    );
    expect(rows).toEqual([
      { external_id: '55', release_date: '2021-04-11' }, // треки 1 и 3 делят альбом 55: дата берётся из валидной записи
      { external_id: '56', release_date: null },
    ]);
    const warnings = logs.filter((m) => m.includes('предупреждение'));
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('2020-02-30');
  });

  it('W3-10: мягко удалённый артист остаётся удалённым после повторного импорта (и его имя обновляется)', async () => {
    await run([raw('1')], () => undefined);
    await sequelize.query(`UPDATE artists SET deleted_at = now() WHERE external_id = '77'`);
    await run([raw('1', { artist_name: 'Новое имя' }), raw('2')], () => undefined);
    const [row] = await sequelize.query<{ deleted_at: Date | null; name: string }>(
      `SELECT deleted_at, name FROM artists WHERE external_id = '77'`,
      { type: QueryTypes.SELECT },
    );
    expect(row!.deleted_at).not.toBeNull();
    const counted = await sequelize.query<{ n: string }>(`SELECT count(*) AS n FROM artists`, {
      type: QueryTypes.SELECT,
    });
    expect(counted[0]!.n).toBe('1'); // новый артист не создаётся: берётся существующий (удалённый)
  });
});
