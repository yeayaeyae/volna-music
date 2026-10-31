import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { DeezerClient, parseDeezerTrack } from '../src/integrations/deezer.js';
import { importDeezerRecords } from '../src/integrations/deezer-import.js';
import { importDeezerPopularIfNeeded } from '../src/integrations/deezer-popular.js';
import { sequelize } from '../src/models/index.js';
import { configureAudiusLive } from '../src/services/audius-live.service.js';
import { configureDeezerLive, settleDeezerLive } from '../src/services/deezer-live.service.js';
import { configureJamendoLive } from '../src/services/jamendo-live.service.js';
import { setImportMatchDeps } from '../src/services/import-match.service.js';
import { makeApp } from './setup/auth-helpers.js';
import { truncateAll } from './setup/helpers.js';
import { client, makeSession } from './setup/library-helpers.js';

const app = makeApp();

function rawTrack(id: string, title = `Song ${id}`, extra: Record<string, unknown> = {}) {
  return {
    id: Number(id),
    title,
    readable: true,
    duration: 200,
    link: `https://www.deezer.com/track/${id}`,
    preview: `https://cdnt-preview.dzcdn.net/old-${id}.mp3`,
    artist: {
      id: 77,
      name: 'Daft Punk',
      picture_xl: 'https://img.example/artist/xl.jpg',
      picture_medium: 'https://img.example/artist/m.jpg',
    },
    album: {
      id: 5,
      title: 'Album',
      cover_xl: `https://img.example/${id}/xl.jpg`,
      cover_medium: `https://img.example/${id}/m.jpg`,
    },
    ...extra,
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const list = (data: unknown[]) => json({ data });

function newClient(fetchImpl: typeof fetch, extra = {}) {
  return new DeezerClient({
    fetch: fetchImpl,
    minIntervalMs: 0,
    maxRetries: 2,
    sleep: async () => undefined,
    ...extra,
  });
}

const deezerTracks = async () =>
  Number(
    (
      (await sequelize.query(`SELECT count(*) AS n FROM tracks WHERE source='deezer'`, {
        type: QueryTypes.SELECT,
      })) as Array<{ n: string }>
    )[0]!.n,
  );

beforeEach(async () => {
  await truncateAll(sequelize);
});
afterEach(() => {
  configureDeezerLive(null);
  configureAudiusLive(null);
  configureJamendoLive(null);
  setImportMatchDeps();
});
afterAll(async () => {
  await sequelize.close();
});

describe('клиент и разбор Deezer', () => {
  it('повторяет 5xx и quota (code 4), потом сдаётся', async () => {
    let n = 0;
    const f = vi.fn(async () => {
      n += 1;
      if (n === 1) return json({}, 503);
      if (n === 2) return json({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } });
      return list([rawTrack('1')]);
    });
    const c = newClient(f as unknown as typeof fetch);
    expect(await c.chart(0)).toHaveLength(1);
    expect(c.requests).toBe(3);
    const always = vi.fn(async () => json({ error: { code: 4 } }));
    await expect(newClient(always as unknown as typeof fetch).chart(0)).rejects.toMatchObject({
      kind: 'rate_limited',
    });
  });

  it('parseDeezerTrack: нужны артист и название, превью не нужно в DTO', () => {
    expect(parseDeezerTrack({ id: 1, title: '', artist: { id: 1, name: 'A' } })).toBeNull();
    const t = parseDeezerTrack(rawTrack('9'))!;
    expect(t.cover).toBe('https://img.example/9/xl.jpg');
    expect(t.coverThumb).toBe('https://img.example/9/m.jpg');
    expect(t.hasPreview).toBe(true);
  });
});

describe('импорт Deezer', () => {
  it('идемпотентен, внешние обложки, превью-URL не хранится', async () => {
    const raws = [rawTrack('1'), rawTrack('2'), rawTrack('3', 'No preview', { preview: '' })];
    const first = await importDeezerRecords(raws, { sequelize });
    expect(first.map((s) => s.inserted)).toEqual([true, true]);
    const again = await importDeezerRecords(raws, { sequelize });
    expect(again.map((s) => s.inserted)).toEqual([false, false]);
    expect(await deezerTracks()).toBe(2);
    const rows = (await sequelize.query(
      `SELECT audio_url, source_url FROM tracks WHERE source='deezer' ORDER BY id`,
      { type: QueryTypes.SELECT },
    )) as Array<{ audio_url: string; source_url: string }>;
    expect(rows[0]!.audio_url).toBe('https://api.deezer.com/track/1');
    expect(rows[0]!.audio_url).not.toContain('dzcdn');
    expect(rows[0]!.source_url).toBe('https://www.deezer.com/track/1');
  });

  it('DTO: isPreview, previewSeconds, listenLinks; стрим - 302 на свежее превью, нет превью - 404', async () => {
    const [saved] = await importDeezerRecords([rawTrack('42', 'Get Lucky & Co')], { sequelize });
    const res = await request(app).get(`/api/tracks/${saved!.trackId}`);
    expect(res.status).toBe(200);
    const dto = res.body.data;
    expect(dto.source).toBe('deezer');
    expect(dto.isPreview).toBe(true);
    expect(dto.previewSeconds).toBe(30);
    expect(dto.sourceUrl).toBe('https://www.deezer.com/track/42');
    expect(dto.coverUrl).toBe('https://img.example/42/xl.jpg');
    const q = encodeURIComponent('Daft Punk Get Lucky & Co');
    expect(dto.listenLinks).toEqual({
      yandex: `https://music.yandex.ru/search?text=${q}`,
      vk: `https://vk.com/audio?q=${q}`,
      spotify: `https://open.spotify.com/search/${q}`,
    });

    const f = vi.fn(async () => json({ id: 42, preview: 'https://cdn.example/fresh-42.mp3?hdnea=x' }));
    configureDeezerLive({ client: newClient(f as unknown as typeof fetch), sequelize });
    const su = await request(app).get(`/api/tracks/${saved!.trackId}/stream-url`);
    const stream = await request(app).get(su.body.data.url as string);
    expect(stream.status).toBe(302);
    expect(stream.headers.location).toBe('https://cdn.example/fresh-42.mp3?hdnea=x');
    await request(app).get(su.body.data.url as string);
    expect(f).toHaveBeenCalledTimes(1); // кэш 10 минут

    const g = vi.fn(async () => json({ id: 42, preview: '' }));
    configureDeezerLive({ client: newClient(g as unknown as typeof fetch), sequelize });
    const none = await request(app).get(su.body.data.url as string);
    expect(none.status).toBe(404);
  });

  it('обычные треки без полей превью', async () => {
    const res = await request(app).get('/api/tracks?limit=5');
    for (const t of res.body.data as Array<Record<string, unknown>>) {
      expect(t.isPreview).toBeUndefined();
      expect(t.listenLinks).toBeUndefined();
    }
  });

  it('автоимпорт: chart/0 и жанры, повтор не нужен при достаточном каталоге; сбой прохода логируется', async () => {
    const paths: string[] = [];
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      if (url.pathname === '/chart/152/tracks') return json({}, 500);
      const base = url.pathname === '/chart/0/tracks' ? 100 : Number(url.pathname.split('/')[2]) * 1000;
      return list([rawTrack(String(base + 1)), rawTrack(String(base + 2))]);
    });
    const logs: string[] = [];
    const imported = await importDeezerPopularIfNeeded({
      sequelize,
      client: newClient(f as unknown as typeof fetch, { maxRetries: 0 }),
      pauseMs: 0,
      log: (m) => logs.push(m),
    });
    expect(paths[0]).toBe('/chart/0/tracks');
    expect(paths.length).toBeGreaterThan(5);
    expect(imported).toBeGreaterThan(10);
    expect(logs.some((l) => l.includes('проход не выполнен'))).toBe(true);
  });
});

describe('живой поиск Deezer', () => {
  const search = (q: string) =>
    request(app).get(`/api/search?q=${encodeURIComponent(q)}&type=track`);

  it('догружает, отдаёт найденное, meta.deezer; кэш не повторяет запрос', async () => {
    const f = vi.fn(async () => list([rawTrack('11', 'Harder Better')]));
    configureDeezerLive({ client: newClient(f as unknown as typeof fetch, { maxRetries: 0 }), sequelize });
    const res = await search('harder');
    expect(res.body.meta.deezer).toEqual({ queried: true, imported: 1 });
    expect((res.body.data.tracks as Array<{ title: string }>).map((t) => t.title)).toContain(
      'Harder Better',
    );
    await settleDeezerLive();
    await search('harder');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('выключено: meta.deezer нет', async () => {
    const res = await search('anything');
    expect(res.body.meta.deezer).toBeUndefined();
  });

  it('страница артиста Deezer догружает топ', async () => {
    await importDeezerRecords([rawTrack('1')], { sequelize });
    const f = vi.fn(async (input: string | URL | Request) => {
      expect(new URL(String(input)).pathname).toBe('/artist/77/top');
      return list([rawTrack('21', 'One More Time')]);
    });
    configureDeezerLive({ client: newClient(f as unknown as typeof fetch, { maxRetries: 0 }), sequelize });
    const res = await request(app).get('/api/artists/daft-punk');
    expect(res.status).toBe(200);
    await settleDeezerLive();
    expect(await deezerTracks()).toBe(2);
  });
});

describe('перенос музыки: Deezer после Audius', () => {
  it('missing находится в Deezer и импортируется как deezer-new', async () => {
    const empty = vi.fn(async () => json({ data: [] }));
    const f = vi.fn(async () => list([rawTrack('31', 'Blue Monday', { artist: { id: 8, name: 'New Order' } })]));
    setImportMatchDeps({
      audiusClient: new (await import('../src/integrations/audius.js')).AudiusClient({
        fetch: empty as unknown as typeof fetch,
        minIntervalMs: 0,
        maxRetries: 0,
      }),
      deezerClient: newClient(f as unknown as typeof fetch),
    });
    const me = await makeSession('anna');
    const res = await client(app, me)
      .post('/api/import/match')
      .send({ items: [{ artist: 'New Order', title: 'Blue Monday' }], lookupExternal: true });
    expect(res.status).toBe(200);
    expect(res.body.data[0].status).toBe('matched');
    expect(res.body.data[0].source).toBe('deezer-new');
    expect(res.body.meta.external.requests).toBe(2);
  });
});

describe('поиск: стоп-слова и внешний поиск по качеству', () => {
  it('«the weeknd»: мусор по стоп-словам не мешает, сначала треки The Weeknd', async () => {
    const junk = Array.from({ length: 12 }, (_, i) =>
      rawTrack(String(900 + i), `Ghost Town's of the West ${i}`, {
        artist: { id: 500 + i, name: `Cowboy ${i}` },
      }),
    );
    await importDeezerRecords(junk, { sequelize });
    const weeknd = [
      rawTrack('701', 'Blinding Lights', { artist: { id: 9, name: 'The Weeknd' } }),
      rawTrack('702', 'Starboy', { artist: { id: 9, name: 'The Weeknd' } }),
    ];
    const f = vi.fn(async () => list(weeknd));
    configureDeezerLive({ client: newClient(f as unknown as typeof fetch, { maxRetries: 0 }), sequelize });
    const res = await request(app).get('/api/search?q=the%20weeknd&type=track');
    expect(f).toHaveBeenCalledTimes(1);
    const tracks = res.body.data.tracks as Array<{ title: string; artists: Array<{ name: string }> }>;
    expect(tracks.slice(0, 2).every((t) => t.artists[0]!.name === 'The Weeknd')).toBe(true);
    expect(tracks.some((t) => t.title.startsWith('Ghost Town'))).toBe(false);
  });
});

describe('HTML-сущности в названиях', () => {
  it('импорт декодирует &amp; &quot; &#39;', async () => {
    const [saved] = await importDeezerRecords(
      [rawTrack('55', 'Rock &quot;n&quot; Roll &#39;99', { artist: { id: 3, name: 'John Dada &amp; the Weathermen' } })],
      { sequelize },
    );
    const res = await request(app).get(`/api/tracks/${saved!.trackId}`);
    expect(res.body.data.title).toBe('Rock "n" Roll \'99');
    expect(res.body.data.artists[0].name).toBe('John Dada & the Weathermen');
  });
});
