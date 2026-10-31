import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { MAX_PLAYLIST_TRACKS, MAX_PLAYLISTS_PER_USER, type ImportMatchResult } from '@volna/shared';
import { env } from '../src/config/env.js';
import { JamendoClient } from '../src/integrations/jamendo.js';
import { setImportLinkDeps } from '../src/services/import-link.service.js';
import { JAMENDO_LOOKUP_MAX, setImportMatchDeps } from '../src/services/import-match.service.js';
import { Like, Playlist, PlaylistTrack, sequelize } from '../src/models/index.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeArtist, makeManyTracks, makeTrack } from './setup/catalog-factories.js';
import { truncateAll } from './setup/helpers.js';
import { client, makeSession, type TestSession } from './setup/library-helpers.js';
import { useTempStorage, type TempStorage } from './setup/media-helpers.js';

const app = makeApp();
let me: TestSession;
let temp: TempStorage;

beforeEach(async () => {
  await truncateAll(sequelize);
  me = await makeSession('anna');
  temp = await useTempStorage();
});

afterEach(async () => {
  setImportLinkDeps();
  setImportMatchDeps();
  env.SPOTIFY_CLIENT_ID = '';
  env.SPOTIFY_CLIENT_SECRET = '';
  await temp.cleanup();
});

afterAll(async () => {
  await sequelize.close();
});

const as = (s?: TestSession, a: ReturnType<typeof makeApp> = app) => client(a, s);
const post = (path: string, body: unknown, s: TestSession | null = me) =>
  as(s ?? undefined)
    .post(`/api/import${path}`)
    .send(body as object);

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

// ---------------------------------------------------------------- parse

describe('POST /api/import/parse', () => {
  it('требует Bearer', async () => {
    const res = await post('/parse', { source: 'text', content: 'A - B' }, null);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('text: items и meta, ответ не кэшируется', async () => {
    const res = await post('/parse', {
      source: 'text',
      content: '1. Земфира — Хочешь? 3:45\nмусор\nNirvana - Come as You Are',
    });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body).toEqual({
      data: {
        items: [
          { artist: 'Земфира', title: 'Хочешь?' },
          { artist: 'Nirvana', title: 'Come as You Are' },
        ],
      },
      meta: { total: 2, skipped: 1, truncated: false },
    });
  });

  it('csv (Exportify) с альбомом', async () => {
    const res = await post('/parse', {
      source: 'csv',
      content: 'Track URI,Track Name,Album Name,Artist Name(s)\nuri,Song,Alb,A;B',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([{ artist: 'A, B', title: 'Song', album: 'Alb' }]);
  });

  it('truncated при более чем 2000 позиций', async () => {
    const content = Array.from({ length: 2010 }, (_, i) => `A${i} - T${i}`).join('\n');
    const res = await post('/parse', { source: 'text', content });
    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(2000);
    expect(res.body.meta).toEqual({ total: 2000, skipped: 0, truncated: true });
  });

  it('CSV без нужных колонок - 400 с details по content', async () => {
    const res = await post('/parse', { source: 'csv', content: 'a,b\n1,2' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].field).toBe('content');
  });

  it('валидация: нет source, пустой и слишком большой content', async () => {
    for (const body of [
      {},
      { source: 'xml', content: 'A - B' },
      { source: 'text' },
      { source: 'text', content: '' },
    ]) {
      const res = await post('/parse', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    // 1 МБ + 1 символ
    const big = await post('/parse', { source: 'text', content: 'a'.repeat(1_000_001) });
    expect(big.status).toBe(400);
    expect(big.body.error.details[0].field).toBe('content');
    // ровно 1 МБ - допустимо
    const ok = await post('/parse', { source: 'text', content: `A - B\n${'x'.repeat(999_994)}` });
    expect(ok.status).toBe(200);
  });
});

// ---------------------------------------------------------------- link

type FetchMock = ReturnType<
  typeof vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>
>;

function deezerWeb(handlers: Record<string, () => Response | Promise<Response>>): FetchMock {
  const mock: FetchMock = vi.fn(async (input) => {
    const url = new URL(String(input));
    const key = `${url.hostname}${url.pathname}${url.search}`;
    const handler = handlers[key];
    if (!handler) return new Response('nope', { status: 404 });
    return handler();
  });
  return mock;
}

const dz = (i: number) => ({
  title: `Song ${i}`,
  artist: { name: `Artist ${i}` },
  album: { title: `Album ${i}` },
});

describe('POST /api/import/link: Deezer', () => {
  it('плейлист: название и позиции, постраничная загрузка', async () => {
    const page = (from: number, count: number, next: boolean) =>
      json({
        data: Array.from({ length: count }, (_, i) => dz(from + i)),
        ...(next && { next: 'https://api.deezer.com/x' }),
      });
    const fetchMock = deezerWeb({
      'api.deezer.com/playlist/908622995': () => json({ title: 'Мой плейлист', public: true }),
      'api.deezer.com/playlist/908622995/tracks?index=0&limit=100': () => page(0, 100, true),
      'api.deezer.com/playlist/908622995/tracks?index=100&limit=100': () => page(100, 30, false),
    });
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

    const res = await post('/link', { url: 'https://www.deezer.com/ru/playlist/908622995' });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Мой плейлист');
    expect(res.body.data.items).toHaveLength(130);
    expect(res.body.data.items[0]).toEqual({
      artist: 'Artist 0',
      title: 'Song 0',
      album: 'Album 0',
    });
    expect(res.body.meta).toEqual({
      source: 'deezer',
      kind: 'playlist',
      total: 130,
      truncated: false,
    });
    // только запросы к api.deezer.com и без автоматических редиректов
    for (const [url, init] of fetchMock.mock.calls) {
      expect(new URL(String(url)).hostname).toBe('api.deezer.com');
      expect(init?.redirect).toBe('manual');
    }
  });

  it('альбом: название альбома попадает в каждую позицию', async () => {
    const fetchMock = deezerWeb({
      'api.deezer.com/album/42': () => json({ title: 'Лето' }),
      'api.deezer.com/album/42/tracks?index=0&limit=100': () =>
        json({
          data: [
            { title: 'Один', artist: { name: 'Волна' } },
            { title: 'Два', artist: { name: 'Волна' } },
          ],
        }),
    });
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

    const res = await post('/link', { url: 'https://www.deezer.com/album/42' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      name: 'Лето',
      items: [
        { artist: 'Волна', title: 'Один', album: 'Лето' },
        { artist: 'Волна', title: 'Два', album: 'Лето' },
      ],
    });
    expect(res.body.meta.kind).toBe('album');
  });

  it('до 2000 позиций: остальное отбрасывается, truncated', async () => {
    const fetchMock: FetchMock = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/playlist/7') return json({ title: 'Большой', public: true });
      const index = Number(url.searchParams.get('index'));
      return json({
        data: Array.from({ length: 100 }, (_, i) => dz(index + i)),
        next: 'https://api.deezer.com/more',
      });
    });
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

    const res = await post('/link', { url: 'https://www.deezer.com/playlist/7' });

    expect(res.status).toBe(200);
    expect(res.body.data.items).toHaveLength(2000);
    expect(res.body.meta.truncated).toBe(true);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(23);
  });

  it('закрытый плейлист и ошибка 800 - 422 SOURCE_NOT_FOUND', async () => {
    setImportLinkDeps({
      fetch: deezerWeb({
        'api.deezer.com/playlist/1': () => json({ title: 'Секрет', public: false }),
        'api.deezer.com/playlist/2': () => json({ error: { type: 'DataException', code: 800 } }),
      }) as unknown as typeof fetch,
    });
    for (const id of [1, 2, 3]) {
      const res = await post('/link', { url: `https://www.deezer.com/playlist/${id}` });
      expect(res.status, String(id)).toBe(422);
      expect(res.body.error.code).toBe('SOURCE_NOT_FOUND');
    }
  });

  it('сеть недоступна, 5xx и редирект API - 502 SOURCE_UNAVAILABLE (редирект не выполняется)', async () => {
    const failing = vi.fn(async () => {
      throw new Error('boom');
    });
    setImportLinkDeps({ fetch: failing as unknown as typeof fetch });
    expect(
      (await post('/link', { url: 'https://www.deezer.com/playlist/5' })).body.error.code,
    ).toBe('SOURCE_UNAVAILABLE');

    setImportLinkDeps({
      fetch: deezerWeb({
        'api.deezer.com/playlist/6': () => new Response('x', { status: 503 }),
        'api.deezer.com/playlist/8': () =>
          new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }),
      }) as unknown as typeof fetch,
    });
    const five = await post('/link', { url: 'https://www.deezer.com/playlist/6' });
    expect(five.status).toBe(502);
    const redirect = await post('/link', { url: 'https://www.deezer.com/playlist/8' });
    expect(redirect.status).toBe(502);
    expect(redirect.body.error.code).toBe('SOURCE_UNAVAILABLE');
  });

  it('короткая ссылка раскрывается вручную и проверяется по белому списку', async () => {
    const fetchMock: FetchMock = vi.fn(async (input) => {
      const url = new URL(String(input));
      if (url.hostname === 'link.deezer.com') {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://www.deezer.com/en/playlist/11?utm=x' },
        });
      }
      if (url.pathname === '/playlist/11') return json({ title: 'Из короткой', public: true });
      return json({ data: [dz(1)] });
    });
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

    const res = await post('/link', { url: 'https://link.deezer.com/s/abc123' });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Из короткой');
    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://link.deezer.com/s/abc123');
    expect(fetchMock.mock.calls[0]![1]?.redirect).toBe('manual');
  });
});

describe('POST /api/import/link: неподдерживаемое и SSRF', () => {
  it('Яндекс Музыка и прочие площадки - 422 SOURCE_UNSUPPORTED с подсказкой, сеть не используется', async () => {
    const fetchMock: FetchMock = vi.fn(async () => json({}));
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

    for (const url of [
      'https://music.yandex.ru/users/anna/playlists/1000',
      'https://music.yandex.com/album/123',
      'https://soundcloud.com/a/sets/b',
      'https://example.org/playlist/1',
    ]) {
      const res = await post('/link', { url });
      expect(res.status, url).toBe(422);
      expect(res.body.error.code).toBe('SOURCE_UNSUPPORTED');
      expect(res.body.error.message).toContain('TuneMyMusic');
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    'http://127.0.0.1/playlist/1',
    'http://localhost/playlist/1',
    'http://[::1]/playlist/1',
    'https://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5:8080/',
    'https://deezer.com.evil.example/playlist/1',
    'https://evil.example/?u=https://www.deezer.com/playlist/1',
    'https://www.deezer.com.evil.example/playlist/1',
    'https://user:pass@www.deezer.com/playlist/1',
    'https://www.deezer.com:8443/playlist/1',
    'https://api.deezer.com/playlist/1',
    'https://sub.www.deezer.com/playlist/1',
    'ftp://www.deezer.com/playlist/1',
    'file:///etc/passwd',
    'javascript:alert(1)',
  ])('SSRF: %s отклоняется без сетевых запросов', async (url) => {
    const fetchMock: FetchMock = vi.fn(async () => json({}));
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

    const res = await post('/link', { url });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SOURCE_UNSUPPORTED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('редирект короткой ссылки на внутренний адрес запрещён', async () => {
    for (const location of [
      'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1:4000/api/health',
      'https://evil.example/playlist/1',
    ]) {
      const fetchMock: FetchMock = vi.fn(
        async () => new Response(null, { status: 302, headers: { location } }),
      );
      setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

      const res = await post('/link', { url: 'https://link.deezer.com/s/x' });

      expect(res.status, location).toBe(422);
      expect(res.body.error.code).toBe('SOURCE_UNSUPPORTED');
      // сделан только первый запрос (на короткую ссылку), на Location никто не ходил
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('бесконечная цепочка редиректов обрывается', async () => {
    const fetchMock: FetchMock = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://link.deezer.com/s/loop' },
        }),
    );
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });
    const res = await post('/link', { url: 'https://link.deezer.com/s/loop' });
    expect(res.status).toBe(422);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('не ссылка и пустое значение - 400', async () => {
    for (const body of [{}, { url: '' }, { url: 'не ссылка' }, { url: 123 }]) {
      const res = await post('/link', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});

describe('POST /api/import/link: Spotify', () => {
  const SPOTIFY_URL = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M';

  it('без ключей - 422 SOURCE_NOT_CONFIGURED с подсказкой про Exportify', async () => {
    const fetchMock: FetchMock = vi.fn(async () => json({}));
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

    const res = await post('/link', { url: SPOTIFY_URL });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SOURCE_NOT_CONFIGURED');
    expect(res.body.error.message).toContain('Exportify');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('с ключами: client credentials, пагинация, исполнители через запятую', async () => {
    env.SPOTIFY_CLIENT_ID = 'cid';
    env.SPOTIFY_CLIENT_SECRET = 'secret';
    const fetchMock: FetchMock = vi.fn(async (input, init) => {
      const url = new URL(String(input));
      if (url.hostname === 'accounts.spotify.com') {
        expect(init?.method).toBe('POST');
        expect((init?.headers as Record<string, string>).Authorization).toBe(
          `Basic ${Buffer.from('cid:secret').toString('base64')}`,
        );
        return json({ access_token: 'tok', expires_in: 3600 });
      }
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
      if (url.pathname.endsWith('/tracks')) {
        const offset = Number(url.searchParams.get('offset'));
        const row = (n: number) => ({
          track: { name: `T${n}`, artists: [{ name: 'A' }, { name: 'B' }], album: { name: 'Alb' } },
        });
        return offset === 0
          ? json({ items: [row(1), row(2), { track: null }], next: 'https://api.spotify.com/more' })
          : json({ items: [row(3)], next: null });
      }
      return json({ name: 'Мой Spotify' });
    });
    setImportLinkDeps({ fetch: fetchMock as unknown as typeof fetch });

    const res = await post('/link', { url: `${SPOTIFY_URL}?si=abc` });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Мой Spotify');
    expect(res.body.data.items).toEqual([
      { artist: 'A, B', title: 'T1', album: 'Alb' },
      { artist: 'A, B', title: 'T2', album: 'Alb' },
      { artist: 'A, B', title: 'T3', album: 'Alb' },
    ]);
    expect(res.body.meta).toMatchObject({ source: 'spotify', kind: 'playlist', total: 3 });
    for (const [url] of fetchMock.mock.calls) {
      expect(['accounts.spotify.com', 'api.spotify.com']).toContain(new URL(String(url)).hostname);
    }
  });

  it('приватный плейлист (404/403) - SOURCE_NOT_FOUND', async () => {
    env.SPOTIFY_CLIENT_ID = 'cid';
    env.SPOTIFY_CLIENT_SECRET = 'secret';
    setImportLinkDeps({
      fetch: vi.fn(async (input) =>
        new URL(String(input)).hostname === 'accounts.spotify.com'
          ? json({ access_token: 't', expires_in: 3600 })
          : new Response('{}', { status: 404 }),
      ) as unknown as typeof fetch,
    });
    const res = await post('/link', { url: SPOTIFY_URL });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('SOURCE_NOT_FOUND');
  });
});

// ---------------------------------------------------------------- match

async function seedCatalog() {
  const zemfira = await makeArtist({ name: 'Земфира', slug: 'zemfira' });
  const nirvana = await makeArtist({ name: 'Nirvana', slug: 'nirvana' });
  const kino = await makeArtist({ name: 'Кино', slug: 'kino' });
  const hochesh = await makeTrack({ artist: zemfira, title: 'Хочешь?', playCount: 5 });
  const spirit = await makeTrack({
    artist: nirvana,
    title: 'Smells Like Teen Spirit',
    playCount: 9,
  });
  const night = await makeTrack({ artist: kino, title: 'Ночью' });
  const hidden = await makeTrack({ artist: kino, title: 'Скрытая песня', status: 'processing' });
  return { zemfira, nirvana, kino, hochesh, spirit, night, hidden };
}

describe('POST /api/import/match', () => {
  it('matched / ambiguous / missing, транслит, скобки, дубликаты, порядок и meta', async () => {
    const c = await seedCatalog();
    const items = [
      { artist: 'Земфира', title: 'Хочешь' },
      { artist: 'Nirvana', title: 'Smells Like Teen Spirit (Remastered 2011)' },
      { artist: 'Нирвана', title: 'smells like teen spirit' },
      { artist: 'Кино', title: 'Ночь' },
      { artist: 'Неизвестный', title: 'Несуществующая песня' },
      { artist: 'Кино', title: 'Скрытая песня' },
      { artist: 'Земфира', title: 'Хочешь' },
    ];

    const res = await post('/match', { items });

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const results: ImportMatchResult[] = res.body.data;
    expect(results.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(results.map((r) => r.status)).toEqual([
      'matched',
      'matched',
      'matched',
      'ambiguous',
      'missing',
      'missing', // непубликованный трек не находится
      'matched',
    ]);
    expect(results[0]!.track!.id).toBe(c.hochesh.id);
    expect(results[0]!.score).toBeGreaterThanOrEqual(0.95);
    expect(results[1]!.track!.id).toBe(c.spirit.id);
    expect(results[2]!.track!.id).toBe(c.spirit.id);
    expect(results[3]!.track).toBeUndefined();
    expect(results[3]!.candidates!.map((t) => t.id)).toEqual([c.night.id]);
    expect(results[4]).toEqual({ index: 4, status: 'missing', score: expect.any(Number) });
    expect(results[4]!.score).toBeLessThan(0.5);
    expect(results[6]!.track!.id).toBe(c.hochesh.id);
    expect(results.every((r) => r.source === undefined)).toBe(true);
    expect(res.body.meta).toEqual({
      total: 7,
      matched: 4,
      ambiguous: 1,
      missing: 2,
      jamendo: { enabled: false, requests: 0 },
      external: { enabled: false, requests: 0 },
    });
  });

  it('выбирает лучший из нескольких кандидатов (при равенстве - более популярный)', async () => {
    const artist = await makeArtist({ name: 'Группа', slug: 'gruppa' });
    await makeTrack({ artist, title: 'Песня', playCount: 1 });
    const popular = await makeTrack({ artist, title: 'Песня', playCount: 100 });
    const res = await post('/match', { items: [{ artist: 'Группа', title: 'Песня' }] });
    expect(res.body.data[0].track.id).toBe(popular.id);
  });

  it('несколько артистов в позиции: feat. и список', async () => {
    const main = await makeArtist({ name: 'Основной', slug: 'main' });
    const guest = await makeArtist({ name: 'Гость', slug: 'guest' });
    const track = await makeTrack({
      title: 'Дуэт',
      artists: [{ artist: main }, { artist: guest, role: 'feat' }],
    });
    for (const artist of ['Основной feat. Гость', 'Основной, Гость', 'Гость']) {
      const res = await post('/match', { items: [{ artist, title: 'Дуэт (feat. Кто-то)' }] });
      expect(res.body.data[0].status, artist).toBe('matched');
      expect(res.body.data[0].track.id).toBe(track.id);
    }
  });

  it('валидация: пусто, больше 500, пустые поля, lookupJamendo не boolean', async () => {
    const item = { artist: 'A', title: 'T' };
    for (const body of [
      {},
      { items: [] },
      { items: Array.from({ length: 501 }, () => item) },
      { items: [{ artist: '', title: 'T' }] },
      { items: [{ artist: 'A' }] },
      { items: [item], lookupJamendo: 'yes' },
    ]) {
      const res = await post('/match', body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    // ровно 500 - допустимо
    const ok = await post('/match', { items: Array.from({ length: 500 }, () => item) });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toHaveLength(500);
  });

  it('требует Bearer', async () => {
    const res = await post('/match', { items: [{ artist: 'A', title: 'T' }] }, null);
    expect(res.status).toBe(401);
  });
});

// ---------------------------------------------------------------- match + Jamendo

const COVER_BYTES = Buffer.from('fake-jpeg');

function jamendoRaw(
  id: number,
  name: string,
  artist: string,
  license = 'https://creativecommons.org/licenses/by/3.0/',
) {
  return {
    id: String(id),
    name,
    duration: 200,
    artist_id: String(1000 + id),
    artist_name: artist,
    artist_idstr: `artist_${id}`,
    album_id: String(2000 + id),
    album_name: 'LP',
    album_image: `https://usercontent.jamendo.com/?type=album&id=${2000 + id}&width=500`,
    image: `https://usercontent.jamendo.com/?type=album&id=${2000 + id}&width=500`,
    license_ccurl: license,
    position: 1,
    releasedate: '2020-01-01',
    audio: `https://prod-1.storage.jamendo.com/?trackid=${id}&format=mp32`,
    audiodownload: '',
    audiodownload_allowed: false,
    shareurl: `https://www.jamendo.com/track/${id}`,
    musicinfo: { tags: { genres: ['rock'] }, lang: 'ru' },
  };
}

/** Фейковый Jamendo: /tracks по name+artist_name из таблицы, обложки - байты. */
function jamendoWeb(table: Record<string, unknown[]>) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(`${url.hostname}${url.pathname}`);
    if (url.hostname === 'api.jamendo.com') {
      const key = `${url.searchParams.get('name')}|${url.searchParams.get('artist_name')}`;
      const results = table[key] ?? [];
      return json({
        headers: { status: 'success', code: 0, results_count: results.length },
        results,
      });
    }
    return new Response(Uint8Array.from(COVER_BYTES), {
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
    });
  });
  const jamendo = new JamendoClient({
    clientId: 'TEST-KEY',
    fetch: fetchMock as unknown as typeof fetch,
    minIntervalMs: 0,
    sleep: async () => undefined,
  });
  return { calls, fetchMock, jamendo };
}

describe('POST /api/import/match: lookupJamendo', () => {
  it('находит CC-трек в Jamendo, импортирует и возвращает matched с source jamendo-new (идемпотентно)', async () => {
    const web = jamendoWeb({
      'Новая песня|Jam Artist': [jamendoRaw(900, 'Новая песня', 'Jam Artist')],
      'Платная|Jam Artist': [jamendoRaw(901, 'Платная', 'Jam Artist', '')],
    });
    setImportMatchDeps({
      jamendoClient: web.jamendo,
      fetch: web.fetchMock as unknown as typeof fetch,
    });
    const items = [
      { artist: 'Jam Artist', title: 'Новая песня (Remix)' },
      { artist: 'Jam Artist', title: 'Платная' },
      { artist: 'Другой', title: 'Нигде нет' },
    ];

    const first = await post('/match', { items, lookupJamendo: true });

    expect(first.status).toBe(200);
    const [found, noLicense, nothing] = first.body.data as ImportMatchResult[];
    expect(found!.status).toBe('matched');
    expect(found!.source).toBe('jamendo-new');
    expect(found!.track!.title).toBe('Новая песня');
    expect(found!.track!.source).toBe('jamendo');
    expect(found!.track!.streamUrl).toBe(`/api/tracks/${found!.track!.id}/stream`);
    expect(noLicense!.status).toBe('missing'); // без CC-лицензии не импортируется
    expect(nothing!.status).toBe('missing');
    expect(first.body.meta).toMatchObject({
      matched: 1,
      missing: 2,
      jamendo: { enabled: true, requests: 3 },
    });
    // в БД ровно один импортированный трек, обложка и превью скопированы в хранилище
    const rows = await sequelize.query<{ n: string }>(
      `SELECT count(*) AS n FROM tracks WHERE source = 'jamendo'`,
      {
        type: QueryTypes.SELECT,
      },
    );
    expect(Number(rows[0]!.n)).toBe(1);
    expect(found!.track!.coverUrl).toBe('/media/covers/jamendo/2900.jpg');
    expect(found!.track!.coverThumbUrl).toBe('/media/covers/jamendo/thumb/2900.jpg');
    expect(await temp.storage.exists('covers', 'jamendo/thumb/2900.jpg')).toBe(true);
    // Jamendo.audio не скачивается: только API, обложка и превью
    expect(web.calls.filter((c) => c.startsWith('prod-1'))).toEqual([]);

    // повтор: трек теперь в каталоге, запросы в Jamendo не нужны, дублей нет
    const before = web.fetchMock.mock.calls.length;
    const second = await post('/match', { items: [items[0]], lookupJamendo: true });
    expect(second.body.data[0].status).toBe('matched');
    expect(second.body.data[0].track.id).toBe(found!.track!.id);
    expect(second.body.data[0].source).toBeUndefined();
    expect(second.body.meta.jamendo.requests).toBe(0);
    expect(web.fetchMock.mock.calls.length).toBe(before);
    const again = await sequelize.query<{ n: string }>(`SELECT count(*) AS n FROM tracks`, {
      type: QueryTypes.SELECT,
    });
    expect(Number(again[0]!.n)).toBe(1);
  });

  it('без lookupJamendo в Jamendo не ходит', async () => {
    const web = jamendoWeb({
      'Новая песня|Jam Artist': [jamendoRaw(900, 'Новая песня', 'Jam Artist')],
    });
    setImportMatchDeps({ jamendoClient: web.jamendo });
    const res = await post('/match', { items: [{ artist: 'Jam Artist', title: 'Новая песня' }] });
    expect(res.body.data[0].status).toBe('missing');
    expect(web.fetchMock).not.toHaveBeenCalled();
    expect(res.body.meta.jamendo).toEqual({ enabled: false, requests: 0 });
  });

  it('не более 50 запросов в Jamendo за вызов, остальные позиции остаются missing', async () => {
    const web = jamendoWeb({});
    setImportMatchDeps({ jamendoClient: web.jamendo });
    const items = Array.from({ length: 60 }, (_, i) => ({
      artist: `Артист ${i}`,
      title: `Уникальная песня ${i}`,
    }));

    const res = await post('/match', { items, lookupJamendo: true });

    expect(res.status).toBe(200);
    expect(res.body.meta.jamendo).toEqual({ enabled: true, requests: JAMENDO_LOOKUP_MAX });
    expect(web.fetchMock).toHaveBeenCalledTimes(JAMENDO_LOOKUP_MAX);
    expect(res.body.meta.missing).toBe(60);
  });

  it('слишком непохожий трек из Jamendo не принимается', async () => {
    const web = jamendoWeb({
      'Песня|Группа': [jamendoRaw(910, 'Совсем другое', 'Чужой автор')],
    });
    setImportMatchDeps({
      jamendoClient: web.jamendo,
      fetch: web.fetchMock as unknown as typeof fetch,
    });
    const res = await post('/match', {
      items: [{ artist: 'Группа', title: 'Песня' }],
      lookupJamendo: true,
    });
    expect(res.body.data[0].status).toBe('missing');
    expect(await sequelize.query('SELECT 1 FROM tracks', { type: QueryTypes.SELECT })).toHaveLength(
      0,
    );
  });
});

// ---------------------------------------------------------------- apply

describe('POST /api/import/apply', () => {
  it('playlist: создаёт плейлист в порядке trackIds, считает skipped (дубли, невидимые, несуществующие)', async () => {
    const artist = await makeArtist();
    const [t1, t2, t3] = await Promise.all([
      makeTrack({ artist }),
      makeTrack({ artist }),
      makeTrack({ artist }),
    ]);
    const hidden = await makeTrack({ artist, status: 'processing' });

    const res = await post('/apply', {
      target: 'playlist',
      playlistName: 'Из Spotify',
      isPublic: true,
      trackIds: [t3.id, t1.id, t3.id, hidden.id, 999_999, t2.id],
    });

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.data).toEqual({ playlistId: expect.any(Number), added: 3, skipped: 3 });
    const playlist = await Playlist.findByPk(res.body.data.playlistId);
    expect(playlist).toMatchObject({ title: 'Из Spotify', isPublic: true, ownerId: me.user.id });
    const entries = await PlaylistTrack.findAll({
      where: { playlistId: playlist!.id },
      order: [['position', 'ASC']],
    });
    expect(entries.map((e) => [e.trackId, e.position])).toEqual([
      [t3.id, 0],
      [t1.id, 1],
      [t2.id, 2],
    ]);
    // через обычный API плейлист читается так же
    const detail = await as(me).get(`/api/playlists/${playlist!.id}`);
    expect(detail.body.data.tracks.map((e: { track: { id: number } }) => e.track.id)).toEqual([
      t3.id,
      t1.id,
      t2.id,
    ]);
  });

  it('playlist: имя по умолчанию и приватность по умолчанию', async () => {
    const t = await makeTrack();
    const res = await post('/apply', { target: 'playlist', trackIds: [t.id] });
    const playlist = await Playlist.findByPk(res.body.data.playlistId);
    expect(playlist!.title).toMatch(/^Импорт \d{4}-\d{2}-\d{2}$/);
    expect(playlist!.isPublic).toBe(false);
  });

  it('playlist: в плейлист попадают первые 1000 видимых, остальное - skipped', async () => {
    const artist = await makeArtist();
    const tracks = await makeManyTracks(MAX_PLAYLIST_TRACKS + 50, artist);

    const res = await post('/apply', { target: 'playlist', trackIds: tracks.map((t) => t.id) });

    expect(res.status).toBe(200);
    expect(res.body.data.added).toBe(MAX_PLAYLIST_TRACKS);
    expect(res.body.data.skipped).toBe(50);
    expect(await PlaylistTrack.count({ where: { playlistId: res.body.data.playlistId } })).toBe(
      MAX_PLAYLIST_TRACKS,
    );
  });

  it('playlist: если добавлять нечего, плейлист не создаётся', async () => {
    const hidden = await makeTrack({ status: 'processing' });
    const res = await post('/apply', { target: 'playlist', trackIds: [hidden.id, 424_242] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ added: 0, skipped: 2 });
    expect(await Playlist.count()).toBe(0);
  });

  it('playlist: лимит 200 плейлистов - 409 PLAYLIST_LIMIT', async () => {
    const t = await makeTrack();
    await Playlist.bulkCreate(
      Array.from({ length: MAX_PLAYLISTS_PER_USER }, (_, i) => ({
        ownerId: me.user.id,
        title: `P${i}`,
        description: null,
        coverKey: null,
        isPublic: false,
      })),
    );
    const res = await post('/apply', { target: 'playlist', trackIds: [t.id] });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PLAYLIST_LIMIT');
  });

  it('likes: ставит лайки, повтор и невидимые - skipped, дизлайк заменяется лайком', async () => {
    const artist = await makeArtist();
    const [a, b, c] = await Promise.all([
      makeTrack({ artist }),
      makeTrack({ artist }),
      makeTrack({ artist }),
    ]);
    const hidden = await makeTrack({ artist, status: 'processing' });
    await Like.create({ userId: me.user.id, trackId: b.id, value: -1 });
    await Like.create({ userId: me.user.id, trackId: c.id, value: 1 });

    const res = await post('/apply', {
      target: 'likes',
      trackIds: [a.id, b.id, c.id, hidden.id, a.id],
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ added: 2, skipped: 3 });
    const likes = await Like.findAll({
      where: { userId: me.user.id },
      order: [['trackId', 'ASC']],
    });
    expect(likes.map((l) => [l.trackId, l.value])).toEqual(
      [a.id, b.id, c.id].sort((x, y) => x - y).map((id) => [id, 1]),
    );
    const list = await as(me).get('/api/me/likes/tracks');
    expect(list.body.meta.total).toBe(3);

    const again = await post('/apply', { target: 'likes', trackIds: [a.id, b.id] });
    expect(again.body.data).toEqual({ added: 0, skipped: 2 });
  });

  it('чужой пользователь не видит и не затрагивает чужие данные', async () => {
    const other = await makeSession('boris');
    const t = await makeTrack();
    await post('/apply', { target: 'likes', trackIds: [t.id] });
    expect(await Like.count({ where: { userId: other.user.id } })).toBe(0);
  });

  it('валидация и авторизация', async () => {
    for (const body of [
      {},
      { target: 'queue', trackIds: [1] },
      { target: 'likes' },
      { target: 'likes', trackIds: [] },
      { target: 'likes', trackIds: ['1'] },
      { target: 'likes', trackIds: [0] },
      { target: 'likes', trackIds: [1.5] },
      { target: 'likes', trackIds: Array.from({ length: 2001 }, (_, i) => i + 1) },
      { target: 'playlist', playlistName: '   ', trackIds: [1] },
      { target: 'playlist', playlistName: 'x'.repeat(101), trackIds: [1] },
      { target: 'playlist', isPublic: 'yes', trackIds: [1] },
    ]) {
      const res = await post('/apply', body);
      expect(res.status, JSON.stringify(body).slice(0, 80)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await post('/apply', { target: 'likes', trackIds: [1] }, null)).status).toBe(401);
  });
});

// ---------------------------------------------------------------- rate limit

describe('лимит частоты import', () => {
  it('parse, link и match делят один счётчик на пользователя; apply не ограничен', async () => {
    const limited = makeApp({ rateLimit: { importMax: 3 } });
    const other = await makeSession('boris');
    const t = await makeTrack();
    const call = (path: string, body: object, s: TestSession) =>
      as(s, limited).post(`/api/import${path}`).send(body);

    expect((await call('/parse', { source: 'text', content: 'A - B' }, me)).status).toBe(200);
    expect((await call('/link', { url: 'https://example.org/x' }, me)).status).toBe(422);
    expect((await call('/match', { items: [{ artist: 'A', title: 'B' }] }, me)).status).toBe(200);

    for (const [path, body] of [
      ['/parse', { source: 'text', content: 'A - B' }],
      ['/link', { url: 'https://example.org/x' }],
      ['/match', { items: [{ artist: 'A', title: 'B' }] }],
    ] as const) {
      const res = await call(path, body, me);
      expect(res.status, path).toBe(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
      expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    }
    // apply не ограничивается этим лимитом
    expect((await call('/apply', { target: 'likes', trackIds: [t.id] }, me)).status).toBe(200);
    // у другого пользователя собственный счётчик
    expect((await call('/parse', { source: 'text', content: 'A - B' }, other)).status).toBe(200);
  });

  it('неавторизованные запросы получают 401, а не расходуют счётчик', async () => {
    const limited = makeApp({ rateLimit: { importMax: 1 } });
    for (let i = 0; i < 3; i++) {
      const res = await request(limited)
        .post('/api/import/parse')
        .send({ source: 'text', content: 'A - B' });
      expect(res.status).toBe(401);
    }
    const ok = await as(me, limited)
      .post('/api/import/parse')
      .send({ source: 'text', content: 'A - B' });
    expect(ok.status).toBe(200);
  });
});
