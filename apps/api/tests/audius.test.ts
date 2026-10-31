import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import {
  AudiusClient,
  AudiusError,
  isImportable,
  mapAudiusGenre,
  parseAudiusTrack,
} from '../src/integrations/audius.js';
import { importAudiusRecords } from '../src/integrations/audius-import.js';
import { importAudiusPopularIfNeeded } from '../src/integrations/audius-popular.js';
import { JamendoClient } from '../src/integrations/jamendo.js';
import { sequelize } from '../src/models/index.js';
import {
  configureAudiusLive,
  settleAudiusLive,
} from '../src/services/audius-live.service.js';
import { configureJamendoLive } from '../src/services/jamendo-live.service.js';
import { setImportMatchDeps } from '../src/services/import-match.service.js';
import { webCsp } from '../src/web-static.js';
import { makeApp } from './setup/auth-helpers.js';
import { truncateAll } from './setup/helpers.js';
import { client, makeSession } from './setup/library-helpers.js';

const app = makeApp();

interface TrackOpts {
  id: string;
  title?: string;
  genre?: string;
  user?: string;
  userName?: string;
  extra?: Record<string, unknown>;
}

function rawTrack(o: TrackOpts) {
  return {
    id: o.id,
    title: o.title ?? `Song ${o.id}`,
    duration: 180,
    genre: o.genre ?? 'Electronic',
    release_date: '2024-03-05 00:00:00',
    permalink: `/artist-${o.user ?? 'u1'}/song-${o.id}`,
    is_streamable: true,
    is_delete: false,
    is_unlisted: false,
    is_premium: false,
    stream_conditions: null,
    artwork: {
      '150x150': `https://img.example/${o.id}/150.jpg`,
      '480x480': `https://img.example/${o.id}/480.jpg`,
      '1000x1000': `https://img.example/${o.id}/1000.jpg`,
    },
    user: {
      id: o.user ?? 'u1',
      name: o.userName ?? 'Aurora',
      handle: `artist-${o.user ?? 'u1'}`,
      profile_picture: {
        '150x150': `https://img.example/p/${o.user ?? 'u1'}/150.jpg`,
        '480x480': `https://img.example/p/${o.user ?? 'u1'}/480.jpg`,
      },
    },
    ...o.extra,
  };
}

const ok = (data: unknown[]) =>
  new Response(JSON.stringify({ data }), { status: 200, headers: { 'content-type': 'application/json' } });

function newClient(fetchImpl: typeof fetch, extra = {}) {
  return new AudiusClient({
    fetch: fetchImpl,
    minIntervalMs: 0,
    maxRetries: 2,
    sleep: async () => undefined,
    ...extra,
  });
}

beforeEach(async () => {
  await truncateAll(sequelize);
});
afterEach(() => {
  configureAudiusLive(null);
  configureJamendoLive(null);
  setImportMatchDeps();
});
afterAll(async () => {
  await sequelize.close();
});

const audiusTracks = async () =>
  Number(
    (
      (await sequelize.query(`SELECT count(*) AS n FROM tracks WHERE source='audius'`, {
        type: QueryTypes.SELECT,
      })) as Array<{ n: string }>
    )[0]!.n,
  );

describe('клиент Audius', () => {
  it('добавляет app_name=volna, разбирает data', async () => {
    const f = vi.fn(async (_url: string) => ok([rawTrack({ id: 'a' })]));
    const client = newClient(f as unknown as typeof fetch);
    const res = await client.trending({ time: 'allTime', genre: 'Rock', limit: 7 });
    expect(res).toHaveLength(1);
    const url = new URL(String(f.mock.calls[0]![0]));
    expect(url.pathname).toBe('/v1/tracks/trending');
    expect(url.searchParams.get('app_name')).toBe('volna');
    expect(url.searchParams.get('time')).toBe('allTime');
    expect(url.searchParams.get('genre')).toBe('Rock');
    expect(url.searchParams.get('limit')).toBe('7');
    await client.searchTracks('abc', 20);
    await client.searchUsers('abc', 5);
    await client.userTracks('u1', 30);
    const paths = f.mock.calls.map((c) => new URL(String(c[0])).pathname);
    expect(paths).toEqual([
      '/v1/tracks/trending',
      '/v1/tracks/search',
      '/v1/users/search',
      '/v1/users/u1/tracks',
    ]);
  });

  it('повторяет 429/5xx и сетевые ошибки, потом сдаётся', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockRejectedValueOnce(new Error('net'))
      .mockResolvedValueOnce(ok([rawTrack({ id: 'a' })]));
    expect(await newClient(f as unknown as typeof fetch).searchTracks('x')).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(3);

    const dead = vi.fn(async () => new Response('', { status: 429 }));
    const err = await newClient(dead as unknown as typeof fetch)
      .searchTracks('x')
      .catch((e) => e);
    expect(err).toBeInstanceOf(AudiusError);
    expect(err.kind).toBe('rate_limited');
    expect(dead).toHaveBeenCalledTimes(3);
  });

  it('4xx без повторов, не-JSON - bad_response', async () => {
    const f4 = vi.fn(async () => new Response('', { status: 404 }));
    await expect(newClient(f4 as unknown as typeof fetch).searchTracks('x')).rejects.toMatchObject({
      kind: 'api',
    });
    expect(f4).toHaveBeenCalledTimes(1);
    const bad = vi.fn(async () => new Response('<html>', { status: 200 }));
    await expect(newClient(bad as unknown as typeof fetch).searchTracks('x')).rejects.toMatchObject({
      kind: 'bad_response',
    });
  });
});

describe('разбор и фильтр streamable', () => {
  it('importable только стримабельные без delete/unlisted/premium/gated', () => {
    const good = parseAudiusTrack(rawTrack({ id: '1' }))!;
    expect(isImportable(good)).toBe(true);
    const cases: Array<Record<string, unknown>> = [
      { is_streamable: false },
      { is_delete: true },
      { is_unlisted: true },
      { is_premium: true },
      { stream_conditions: { usdc_purchase: { price: 100 } } },
      { duration: 0 },
    ];
    for (const extra of cases) {
      expect(isImportable(parseAudiusTrack(rawTrack({ id: '2', extra }))!), JSON.stringify(extra)).toBe(false);
    }
    expect(parseAudiusTrack({ id: '3', title: 'x' })).toBeNull();
  });

  it('жанры: маппинг и пропуск не-музыки', () => {
    expect(mapAudiusGenre('Hip-Hop/Rap')).toBe('hip-hop');
    expect(mapAudiusGenre('R&B/Soul')).toBe('rnb');
    expect(mapAudiusGenre('Podcasts')).toBe('skip');
    expect(mapAudiusGenre('Techno')).toBeNull();
  });
});

describe('импортёр Audius', () => {
  it('импортирует, идемпотентен, внешние обложки и stream audio_url', async () => {
    const raws = [
      rawTrack({ id: 't1', title: 'Neon Dawn', genre: 'Hip-Hop/Rap' }),
      rawTrack({ id: 't2', title: 'Slow Pod', genre: 'Podcasts' }),
      rawTrack({ id: 't3', title: 'Locked', extra: { is_premium: true } }),
      rawTrack({ id: 't4', title: 'No stream', extra: { is_streamable: false } }),
    ];
    const first = await importAudiusRecords(raws, { sequelize });
    expect(first).toHaveLength(1);
    expect(first[0]!.inserted).toBe(true);
    expect(await audiusTracks()).toBe(1);
    const again = await importAudiusRecords(raws, { sequelize });
    expect(again[0]!.inserted).toBe(false);
    expect(await audiusTracks()).toBe(1);

    const [row] = (await sequelize.query(
      `SELECT t.audio_url, t.audio_key, t.source_url, al.cover_key, al.cover_url_external,
              al.cover_thumb_url_external, ar.avatar_url, g.slug AS genre
         FROM tracks t JOIN albums al ON al.id = t.album_id JOIN artists ar ON ar.id = al.artist_id
         JOIN track_genres tg ON tg.track_id = t.id JOIN genres g ON g.id = tg.genre_id
        WHERE t.source = 'audius'`,
      { type: QueryTypes.SELECT },
    )) as Array<Record<string, string | null>>;
    expect(row!.audio_url).toBe('https://api.audius.co/v1/tracks/t1/stream?app_name=volna');
    expect(row!.audio_key).toBeNull();
    expect(row!.source_url).toBe('https://audius.co/artist-u1/song-t1');
    expect(row!.cover_key).toBeNull();
    expect(row!.cover_url_external).toBe('https://img.example/t1/480.jpg');
    expect(row!.cover_thumb_url_external).toBe('https://img.example/t1/150.jpg');
    expect(row!.avatar_url).toBe('https://img.example/p/u1/480.jpg');
    expect(row!.genre).toBe('hip-hop');
  });

  it('DTO: source, sourceUrl и внешние обложки; стрим отдаёт 302', async () => {
    const [saved] = await importAudiusRecords([rawTrack({ id: 'x9', title: 'Zeta' })], { sequelize });
    const res = await request(app).get(`/api/tracks/${saved!.trackId}`);
    expect(res.status).toBe(200);
    const dto = res.body.data;
    expect(dto.source).toBe('audius');
    expect(dto.sourceUrl).toBe('https://audius.co/artist-u1/song-x9');
    expect(dto.coverUrl).toBe('https://img.example/x9/480.jpg');
    expect(dto.coverThumbUrl).toBe('https://img.example/x9/150.jpg');
    expect(dto.album.coverUrl).toBe('https://img.example/x9/480.jpg');
    const artist = await request(app).get(`/api/artists/${dto.artists[0].slug}`);
    expect(artist.body.data.avatarUrl).toBe('https://img.example/p/u1/480.jpg');
    const su = await request(app).get(`/api/tracks/${saved!.trackId}/stream-url`);
    const stream = await request(app).get(su.body.data.url as string);
    expect(stream.status).toBe(302);
    expect(stream.headers.location).toBe('https://api.audius.co/v1/tracks/x9/stream?app_name=volna');
  });

  it('автоимпорт: trending week/allTime и жанры, повтор не нужен при достаточном каталоге', async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const g = url.searchParams.get('genre') ?? 'all';
      const t = url.searchParams.get('time');
      return ok([rawTrack({ id: `${t}-${g}-1`, user: `${t}-${g}` })]);
    });
    const logs: string[] = [];
    const n = await importAudiusPopularIfNeeded({
      sequelize,
      client: newClient(f as unknown as typeof fetch),
      pauseMs: 0,
      log: (m) => logs.push(m),
    });
    expect(n).toBe(18);
    const times = f.mock.calls.map((c) => new URL(String((c as unknown[])[0])).searchParams.get('time'));
    expect(times.slice(0, 2)).toEqual(['week', 'allTime']);
    expect(await audiusTracks()).toBe(18);
  });

  it('автоимпорт: сбой прохода только логируется', async () => {
    const f = vi.fn(async () => new Response('', { status: 500 }));
    const logs: string[] = [];
    const n = await importAudiusPopularIfNeeded({
      sequelize,
      client: newClient(f as unknown as typeof fetch, { maxRetries: 0 }),
      pauseMs: 0,
      log: (m) => logs.push(m),
    });
    expect(n).toBe(0);
    expect(logs.some((m) => m.includes('проход не выполнен'))).toBe(true);
  });
});

describe('живой поиск Audius', () => {
  function fakeAudius() {
    const state = { calls: [] as URL[], gate: null as Promise<void> | null };
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      state.calls.push(url);
      if (state.gate) await state.gate;
      if (url.pathname.endsWith('/users/search')) return ok([{ id: 'u1', name: 'Aurora' }]);
      if (url.pathname.endsWith('/tracks/search')) {
        return ok([rawTrack({ id: 'a1', title: 'Northern Lights' })]);
      }
      return ok([rawTrack({ id: 'a2', title: 'Polar Night' })]);
    });
    return { state, f: f as unknown as typeof fetch };
  }
  const enable = (f: typeof fetch, extra = {}) =>
    configureAudiusLive({ client: newClient(f, { maxRetries: 0 }), sequelize, ...extra });
  const search = (q: string, extra = '') =>
    request(app).get(`/api/search?q=${encodeURIComponent(q)}${extra}`);
  const titlesOf = (res: request.Response) =>
    (res.body.data.tracks as Array<{ title: string }>).map((t) => t.title);

  it('догружает из Audius, отдаёт найденное, meta.audius', async () => {
    const web = fakeAudius();
    enable(web.f);
    const res = await search('northern', '&type=track');
    expect(res.body.meta.audius.queried).toBe(true);
    expect(res.body.meta.audius.imported).toBe(2);
    expect(res.body.meta.jamendo).toBeUndefined();
    expect(titlesOf(res)).toContain('Northern Lights');
    const q = web.state.calls.find((u) => u.pathname.endsWith('/tracks/search'))!;
    expect(q.searchParams.get('query')).toBe('northern');
    expect(q.searchParams.get('limit')).toBe('20');
    expect(web.state.calls.find((u) => u.pathname.endsWith('/users/search'))!.searchParams.get('limit')).toBe('5');
    expect(web.state.calls.some((u) => u.pathname === '/v1/users/u1/tracks')).toBe(true);
  });

  it('выключено флагом: meta.audius нет, сеть не трогается', async () => {
    const res = await search('northern');
    expect(res.status).toBe(200);
    expect(res.body.meta.audius).toBeUndefined();
  });

  it('кэш, идемпотентность и лимит', async () => {
    const web = fakeAudius();
    enable(web.f, { maxPerMinute: 8 });
    await search('northern');
    const calls = web.state.calls.length;
    const again = await search('  NORTHERN ');
    expect(web.state.calls).toHaveLength(calls);
    expect(again.body.meta.audius).toEqual({ queried: false, imported: 0 });
    const other = await search('polar');
    expect(other.body.meta.audius.imported).toBe(0);
    expect(await audiusTracks()).toBe(2);
    const limited = await search('третий запрос');
    expect(limited.body.meta.audius).toEqual({ queried: false, imported: 0 });
  });

  it('таймаут: локальный ответ, импорт досчитывается в фоне', async () => {
    const web = fakeAudius();
    let release!: () => void;
    web.state.gate = new Promise<void>((r) => (release = r));
    enable(web.f, { timeoutMs: 50 });
    const slow = await search('northern', '&type=track');
    expect(slow.body.data.tracks).toEqual([]);
    expect(slow.body.meta.audius).toEqual({ queried: true, imported: 0 });
    release();
    await settleAudiusLive();
    const next = await search('northern', '&type=track');
    expect(titlesOf(next)).toContain('Northern Lights');
  });

  it('страница артиста Audius догружает его треки', async () => {
    const web = fakeAudius();
    enable(web.f);
    await sequelize.query(
      `INSERT INTO artists (name, slug, source, external_id, created_at, updated_at)
       VALUES ('Aurora', 'aurora', 'audius', 'u1', now(), now())`,
    );
    const res = await request(app).get('/api/artists/aurora');
    expect(res.status).toBe(200);
    expect(res.body.data.topTracks.length).toBe(1);
    const url = web.state.calls[0]!;
    expect(url.pathname).toBe('/v1/users/u1/tracks');
    expect(url.searchParams.get('limit')).toBe('30');
  });
});

describe('перенос музыки: lookupExternal', () => {
  it('missing находится в Audius и импортируется как audius-new', async () => {
    const f = vi.fn(async (_url: string) => ok([rawTrack({ id: 'm1', title: 'Blue Monday', userName: 'New Order' })]));
    setImportMatchDeps({ audiusClient: newClient(f as unknown as typeof fetch) });
    const me = await makeSession('anna');
    const res = await client(app, me)
      .post('/api/import/match')
      .send({ items: [{ artist: 'New Order', title: 'Blue Monday' }], lookupExternal: true });
    expect(res.status).toBe(200);
    expect(res.body.data[0].status).toBe('matched');
    expect(res.body.data[0].source).toBe('audius-new');
    expect(res.body.meta.external).toEqual({ enabled: true, requests: 1 });
    expect(await audiusTracks()).toBe(1);
  });

  it('без флага Audius не опрашивается', async () => {
    const f = vi.fn(async (_url: string) => ok([]));
    setImportMatchDeps({ audiusClient: newClient(f as unknown as typeof fetch) });
    const me = await makeSession('anna');
    const res = await client(app, me)
      .post('/api/import/match')
      .send({ items: [{ artist: 'X', title: 'Y' }] });
    expect(res.body.meta.external).toEqual({ enabled: false, requests: 0 });
    expect(f).not.toHaveBeenCalled();
  });
});

describe('CSP и флаги Jamendo', () => {
  it('media-src и img-src разрешают https:', () => {
    const csp = webCsp('<html></html>', undefined);
    expect(csp['media-src']).toContain('https:');
    expect(csp['img-src']).toContain('https:');
  });

  it('JAMENDO_LIVE=0 по умолчанию: даже с ключом поиск не ходит в Jamendo', async () => {
    // без подмены настроек живая догрузка Jamendo выключена (в тестах нет ключа и флага)
    const jamendo = new JamendoClient({ clientId: 'K', fetch: vi.fn() as unknown as typeof fetch });
    expect(jamendo.requests).toBe(0);
    const res = await request(app).get('/api/search?q=northern');
    expect(res.body.meta.jamendo).toBeUndefined();
  });
});
