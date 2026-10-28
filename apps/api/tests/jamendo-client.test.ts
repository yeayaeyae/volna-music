import { describe, expect, it, vi } from 'vitest';
import {
  JamendoClient,
  JamendoError,
  buildAttribution,
  parseCcLicense,
  parseJamendoTrack,
} from '../src/integrations/jamendo.js';
import { fixture } from './setup/fixtures.js';

const SECRET = 'SECRET-KEY-123';

const json = (body: string, init: ResponseInit = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'application/json' }, ...init });

interface Harness {
  client: JamendoClient;
  fetch: ReturnType<typeof vi.fn>;
  sleeps: number[];
  setNow: (ms: number) => void;
}

function harness(
  responses: Array<Response | Error>,
  options: { minIntervalMs?: number; maxRetries?: number } = {},
): Harness {
  let now = 1_000_000;
  const sleeps: number[] = [];
  const queue = [...responses];
  const fetchMock = vi.fn(async () => {
    const next = queue.shift();
    if (next === undefined) throw new Error('ответы закончились');
    if (next instanceof Error) throw next;
    return next;
  });
  const client = new JamendoClient({
    clientId: SECRET,
    fetch: fetchMock as unknown as typeof fetch,
    minIntervalMs: options.minIntervalMs ?? 0,
    maxRetries: options.maxRetries ?? 4,
    backoffBaseMs: 1000,
    random: () => 0,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
  });
  return { client, fetch: fetchMock, sleeps, setNow: (ms) => (now = ms) };
}

const calledUrl = (h: Harness, call = 0) => new URL(String(h.fetch.mock.calls[call]![0]));

describe('JamendoClient.getTracks', () => {
  it('формирует запрос по документации API v3.0', async () => {
    const h = harness([json(fixture('tracks-rock-page1.json'))]);
    const page = await h.client.getTracks({
      tags: 'rock',
      limit: 50,
      offset: 100,
      order: 'popularity_week',
    });

    const url = calledUrl(h);
    expect(url.origin + url.pathname).toBe('https://api.jamendo.com/v3.0/tracks/');
    expect(url.searchParams.get('client_id')).toBe(SECRET);
    expect(url.searchParams.get('format')).toBe('json');
    expect(url.searchParams.get('limit')).toBe('50');
    expect(url.searchParams.get('offset')).toBe('100');
    expect(url.searchParams.get('tags')).toBe('rock');
    expect(url.searchParams.get('order')).toBe('popularity_week');
    expect(url.searchParams.get('include')).toBe('musicinfo licenses lyrics');
    expect(url.searchParams.get('audioformat')).toBe('mp32');
    // список через «+» (пробел в query), а не %2B
    expect(url.search).toContain('include=musicinfo+licenses+lyrics');
    expect(page.results).toHaveLength(8);
    expect(page.resultsCount).toBe(8);
  });

  it('limit ограничивается 200, fuzzytags передаются, order по умолчанию popularity_total', async () => {
    const h = harness([json(fixture('tracks-rock-page2.json'))]);
    await h.client.getTracks({ fuzzytags: 'rock+pop', limit: 5000, offset: 0 });
    const url = calledUrl(h);
    expect(url.searchParams.get('limit')).toBe('200');
    expect(url.searchParams.get('fuzzytags')).toBe('rock+pop');
    expect(url.searchParams.get('tags')).toBeNull();
    expect(url.searchParams.get('order')).toBe('popularity_total');
  });

  describe('лимиты запросов', () => {
    it('выдерживает минимальную паузу между запросами', async () => {
      const h = harness(
        [
          json('{"headers":{"status":"success","code":0},"results":[]}'),
          json('{"headers":{"status":"success","code":0},"results":[]}'),
        ],
        {
          minIntervalMs: 600,
        },
      );
      await h.client.getTracks({ tags: 'a', limit: 1, offset: 0 });
      expect(h.sleeps).toEqual([]); // первый запрос без ожидания
      h.setNow(1_000_000 + 100); // с прошлого запроса прошло ~100 мс
      await h.client.getTracks({ tags: 'a', limit: 1, offset: 1 });
      expect(h.sleeps).toEqual([500]);
      expect(h.client.requests).toBe(2);
    });

    it('429: повтор с паузой из Retry-After', async () => {
      const h = harness([
        new Response('', { status: 429, headers: { 'retry-after': '2' } }),
        json(fixture('tracks-rock-page2.json')),
      ]);
      const page = await h.client.getTracks({ tags: 'rock', limit: 10, offset: 0 });
      expect(page.results).toHaveLength(2);
      expect(h.sleeps).toEqual([2000]);
      expect(h.client.requests).toBe(2);
    });

    it('5xx: экспоненциальная пауза 1, 2, 4 с и успех на четвёртой попытке', async () => {
      const h = harness([
        new Response('', { status: 503 }),
        new Response('', { status: 502 }),
        new Response('', { status: 500 }),
        json(fixture('tracks-rock-page2.json')),
      ]);
      await h.client.getTracks({ tags: 'rock', limit: 10, offset: 0 });
      expect(h.sleeps).toEqual([1000, 2000, 4000]);
    });

    it('сетевые ошибки тоже повторяются', async () => {
      const h = harness([new TypeError('fetch failed'), json(fixture('tracks-rock-page2.json'))]);
      const page = await h.client.getTracks({ tags: 'rock', limit: 10, offset: 0 });
      expect(page.results).toHaveLength(2);
      expect(h.sleeps).toEqual([1000]);
    });

    it('после исчерпания повторов: unavailable (5xx) или rate_limited (429)', async () => {
      const failing = harness(Array.from({ length: 5 }, () => new Response('', { status: 503 })));
      await expect(
        failing.client.getTracks({ tags: 'x', limit: 1, offset: 0 }),
      ).rejects.toMatchObject({
        kind: 'unavailable',
        status: 503,
      });
      expect(failing.client.requests).toBe(5); // 1 + 4 повтора
      expect(failing.sleeps).toEqual([1000, 2000, 4000, 8000]);

      const limited = harness(
        Array.from({ length: 3 }, () => new Response('', { status: 429 })),
        {
          maxRetries: 2,
        },
      );
      await expect(
        limited.client.getTracks({ tags: 'x', limit: 1, offset: 0 }),
      ).rejects.toMatchObject({
        kind: 'rate_limited',
      });
    });

    it('Retry-After ограничен минутой', async () => {
      const h = harness([
        new Response('', { status: 429, headers: { 'retry-after': '99999' } }),
        json(fixture('tracks-rock-page2.json')),
      ]);
      await h.client.getTracks({ tags: 'rock', limit: 10, offset: 0 });
      expect(h.sleeps).toEqual([60_000]);
    });
  });

  describe('ошибки без повторов', () => {
    it('401/403 -> auth', async () => {
      const h = harness([new Response('', { status: 401 })]);
      await expect(h.client.getTracks({ tags: 'x', limit: 1, offset: 0 })).rejects.toMatchObject({
        kind: 'auth',
        status: 401,
      });
      expect(h.client.requests).toBe(1);
    });

    it('404 -> api', async () => {
      const h = harness([new Response('', { status: 404 })]);
      await expect(h.client.getTracks({ tags: 'x', limit: 1, offset: 0 })).rejects.toMatchObject({
        kind: 'api',
      });
    });

    it('HTTP 200 с headers.status=failed и неверным ключом -> auth', async () => {
      const h = harness([json(fixture('error-invalid-client.json'))]);
      await expect(h.client.getTracks({ tags: 'x', limit: 1, offset: 0 })).rejects.toMatchObject({
        kind: 'auth',
      });
    });

    it('не JSON и неожиданная структура -> bad_response', async () => {
      await expect(
        harness([new Response('<html>oops</html>', { status: 200 })]).client.getTracks({
          tags: 'x',
          limit: 1,
          offset: 0,
        }),
      ).rejects.toMatchObject({ kind: 'bad_response' });
      await expect(
        harness([json('{"results":[]}')]).client.getTracks({ tags: 'x', limit: 1, offset: 0 }),
      ).rejects.toMatchObject({ kind: 'bad_response' });
      await expect(
        harness([json('[1,2]')]).client.getTracks({ tags: 'x', limit: 1, offset: 0 }),
      ).rejects.toMatchObject({ kind: 'bad_response' });
    });

    it('ключ никогда не попадает в текст ошибок', async () => {
      const scenarios: Array<Array<Response | Error>> = [
        [json(fixture('error-invalid-client.json'))],
        [new Response('', { status: 401 })],
        [new Response('', { status: 404 })],
        [new Error(`fetch failed for https://api.jamendo.com/v3.0/tracks/?client_id=${SECRET}`)],
        [new Response('', { status: 500 })],
        [new Response('not json', { status: 200 })],
      ];
      for (const responses of scenarios) {
        const h = harness(responses, { maxRetries: 0 });
        const error = await h.client
          .getTracks({ tags: 'x', limit: 1, offset: 0 })
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(JamendoError);
        const text = `${(error as Error).message} ${(error as Error).stack ?? ''} ${JSON.stringify(error)}`;
        expect(text).not.toContain(SECRET);
      }
    });
  });
});

describe('parseJamendoTrack', () => {
  const results = JSON.parse(fixture('tracks-rock-page1.json')).results as unknown[];

  it('разбирает реалистичный ответ', () => {
    const track = parseJamendoTrack(results[0])!;
    expect(track).toMatchObject({
      id: '1848357',
      name: 'mañana será tarde',
      duration: 272,
      artistId: '421168',
      artistName: 'fankel',
      albumId: '368084',
      licenseCcUrl: 'http://creativecommons.org/licenses/by-nc-nd/3.0/',
      position: 1,
      releaseDate: '2021-04-11',
      audioDownloadAllowed: true,
      genres: ['rock'],
    });
    expect(track.audio).toContain('trackid=1848357');
  });

  it('скачивание запрещено, если audiodownload пуст', () => {
    expect(parseJamendoTrack(results[1])!.audioDownloadAllowed).toBe(false);
  });

  it('числа вместо строк и неполные записи', () => {
    const numeric = parseJamendoTrack({
      id: 5,
      name: 'N',
      artist_id: 7,
      artist_name: 'A',
      duration: '61',
    });
    expect(numeric).toMatchObject({ id: '5', artistId: '7', duration: 61, audio: '' });
    expect(parseJamendoTrack({ id: '1', name: '', artist_id: '2', artist_name: 'A' })).toBeNull();
    expect(parseJamendoTrack(null)).toBeNull();
    expect(parseJamendoTrack('str')).toBeNull();
  });
});

describe('parseCcLicense / buildAttribution', () => {
  it.each([
    [
      'http://creativecommons.org/licenses/by-nc-nd/3.0/',
      'CC BY-NC-ND 3.0',
      'https://creativecommons.org/licenses/by-nc-nd/3.0/',
    ],
    [
      'https://creativecommons.org/licenses/by-sa/4.0/',
      'CC BY-SA 4.0',
      'https://creativecommons.org/licenses/by-sa/4.0/',
    ],
    [
      'http://creativecommons.org/licenses/by/3.0/',
      'CC BY 3.0',
      'https://creativecommons.org/licenses/by/3.0/',
    ],
    [
      'http://creativecommons.org/licenses/by-nc/3.0/fr/',
      'CC BY-NC 3.0',
      'https://creativecommons.org/licenses/by-nc/3.0/',
    ],
    [
      'http://creativecommons.org/licenses/by-nc-sa/2.5/',
      'CC BY-NC-SA 2.5',
      'https://creativecommons.org/licenses/by-nc-sa/2.5/',
    ],
    [
      'http://creativecommons.org/publicdomain/zero/1.0/',
      'CC0 1.0',
      'https://creativecommons.org/publicdomain/zero/1.0/',
    ],
  ])('%s -> %s', (url, code, canonical) => {
    expect(parseCcLicense(url)).toEqual({ code, url: canonical });
  });

  it.each([
    '',
    'https://example.com/licenses/all-rights-reserved',
    'http://creativecommons.org/licenses/by-xx/3.0/',
    'http://creativecommons.org/licenses/by/',
    'proprietary',
  ])('не CC: %j -> null', (url) => {
    expect(parseCcLicense(url)).toBeNull();
  });

  it('атрибуция содержит артиста, трек, Jamendo, лицензию и ссылки', () => {
    const track = parseJamendoTrack(
      (JSON.parse(fixture('tracks-rock-page1.json')).results as unknown[])[0],
    )!;
    const license = parseCcLicense(track.licenseCcUrl)!;
    expect(buildAttribution(track, license)).toBe(
      'fankel — mañana será tarde, Jamendo, CC BY-NC-ND 3.0 (https://creativecommons.org/licenses/by-nc-nd/3.0/). Источник: https://www.jamendo.com/track/1848357',
    );
  });
});
