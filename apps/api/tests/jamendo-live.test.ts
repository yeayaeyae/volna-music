import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { JamendoClient } from '../src/integrations/jamendo.js';
import {
  configureJamendoLive,
  settleJamendoLive,
  type LiveDeps,
} from '../src/services/jamendo-live.service.js';
import { sequelize } from '../src/models/index.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeArtist, makeTrack } from './setup/catalog-factories.js';
import { fixture } from './setup/fixtures.js';
import { truncateAll } from './setup/helpers.js';
import { useTempStorage, type TempStorage } from './setup/media-helpers.js';

const app = makeApp();
const ARTISTS_JSON =
  '{"headers":{"status":"success","code":0,"error_message":"","warnings":"","results_count":1},"results":[{"id":"612345","name":"Aurora","image":""}]}';

/** Фейковый Jamendo без сети; gate позволяет «подвесить» ответы API. */
function fakeWeb() {
  const state = { api: [] as URL[], gate: null as Promise<void> | null };
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.jamendo.com') {
      state.api.push(url);
      if (state.gate) await state.gate;
      const body = url.pathname.startsWith('/v3.0/artists')
        ? ARTISTS_JSON
        : fixture('tracks-rock-page1.json');
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(Uint8Array.from(Buffer.from('jpeg')), {
      status: 200,
      headers: { 'content-type': 'image/jpeg' },
    });
  }) as unknown as typeof fetch;
  return { state, fetchImpl };
}

let temp: TempStorage;
let web: ReturnType<typeof fakeWeb>;

function enable(extra: Partial<LiveDeps> = {}) {
  configureJamendoLive({
    client: new JamendoClient({
      clientId: 'SECRET-KEY',
      fetch: web.fetchImpl,
      minIntervalMs: 0,
      maxRetries: 0,
      sleep: async () => undefined,
    }),
    sequelize,
    storage: temp.storage,
    fetch: web.fetchImpl,
    ...extra,
  });
}

const search = (q: string, extra = '') =>
  request(app).get(`/api/search?q=${encodeURIComponent(q)}${extra}`);
const titlesOf = (res: request.Response) =>
  (res.body.data.tracks as Array<{ title: string }>).map((t) => t.title);
const jamendoTracks = async () =>
  Number(
    (
      (await sequelize.query(`SELECT count(*) AS n FROM tracks WHERE source='jamendo'`, {
        type: QueryTypes.SELECT,
      })) as Array<{ n: string }>
    )[0]!.n,
  );

beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
  web = fakeWeb();
  enable();
});
afterEach(async () => {
  configureJamendoLive(null);
  await temp.cleanup();
});
afterAll(async () => {
  await sequelize.close();
});

describe('живой поиск с догрузкой из Jamendo', () => {
  it('мало локальных результатов: спрашивает Jamendo, импортирует и отдаёт найденное', async () => {
    const res = await search('northern', '&type=track');
    expect(res.status).toBe(200);
    expect(res.body.meta.jamendo.queried).toBe(true);
    expect(res.body.meta.jamendo.imported).toBeGreaterThan(0);
    expect(titlesOf(res)).toContain('Northern Lights');
    const trackCall = web.state.api.find((u) => u.pathname.startsWith('/v3.0/tracks'))!;
    expect(trackCall.searchParams.get('search')).toBe('northern');
    expect(trackCall.searchParams.get('limit')).toBe('20');
    expect(trackCall.searchParams.get('include')).toBe('musicinfo licenses');
    const artistCall = web.state.api.find((u) => u.pathname.startsWith('/v3.0/artists'))!;
    expect(artistCall.searchParams.get('namesearch')).toBe('northern');
    expect(artistCall.searchParams.get('limit')).toBe('5');
  });

  it('короткий запрос и достаточно локальных треков: Jamendo не спрашивается', async () => {
    const a = await search('x');
    expect(a.body.meta.jamendo).toEqual({ queried: false, imported: 0 });
    const artist = await makeArtist({ name: 'Local' });
    for (let i = 0; i < 10; i++) await makeTrack({ title: `Rainbow ${i}`, artist });
    const b = await search('rainbow', '&type=track');
    expect(b.body.meta.jamendo).toEqual({ queried: false, imported: 0 });
    expect(web.state.api).toHaveLength(0);
  });

  it('без Jamendo-ключа meta.jamendo нет', async () => {
    configureJamendoLive(null);
    const res = await search('northern');
    expect(res.status).toBe(200);
    expect(res.body.meta.jamendo).toBeUndefined();
  });

  it('кэш: тот же запрос (регистр, пробелы) повторно не ходит в Jamendo', async () => {
    await search('northern');
    const calls = web.state.api.length;
    const again = await search('  NORTHERN ', '&type=track,album');
    expect(web.state.api).toHaveLength(calls);
    expect(again.body.meta.jamendo).toEqual({ queried: false, imported: 0 });
  });

  it('идемпотентность: другой запрос с теми же треками ничего не дублирует', async () => {
    await search('northern');
    const total = await jamendoTracks();
    expect(total).toBeGreaterThan(0);
    const second = await search('polar night');
    expect(second.body.meta.jamendo.queried).toBe(true);
    expect(second.body.meta.jamendo.imported).toBe(0);
    expect(await jamendoTracks()).toBe(total);
  });

  it('лимит обращений: сверх квоты Jamendo не спрашивается, ответ локальный', async () => {
    enable({ maxPerMinute: 3 });
    await search('northern');
    const calls = web.state.api.length;
    const limited = await search('совсем другой запрос');
    expect(limited.status).toBe(200);
    expect(limited.body.meta.jamendo).toEqual({ queried: false, imported: 0 });
    expect(web.state.api).toHaveLength(calls);
  });

  it('лимит сбрасывается через минуту', async () => {
    let now = 1_000_000;
    enable({ maxPerMinute: 3, now: () => now });
    await search('northern');
    now += 61_000;
    const res = await search('polar night');
    expect(res.body.meta.jamendo.queried).toBe(true);
  });

  it('таймаут: локальный ответ, импорт досчитывается в фоне и виден следующему запросу', async () => {
    let release!: () => void;
    web.state.gate = new Promise<void>((r) => (release = r));
    enable({ timeoutMs: 50 });

    const slow = await search('northern', '&type=track');
    expect(slow.status).toBe(200);
    expect(slow.body.data.tracks).toEqual([]);
    expect(slow.body.meta.jamendo).toEqual({ queried: true, imported: 0 });

    release();
    await settleJamendoLive();
    expect(await jamendoTracks()).toBeGreaterThan(0);
    const next = await search('northern', '&type=track');
    expect(titlesOf(next)).toContain('Northern Lights');
    expect(next.body.meta.jamendo.queried).toBe(false);
  });

  it('потолок JAMENDO_MAX_TRACKS: ничего не запрашивает и не импортирует, capped: true', async () => {
    await search('northern');
    const total = await jamendoTracks();
    const calls = web.state.api.length;
    const logs: string[] = [];
    enable({ maxTracks: total, log: (m) => logs.push(m) });
    const res = await search('совсем другой', '&type=track');
    expect(res.status).toBe(200);
    expect(res.body.meta.jamendo).toEqual({ queried: false, imported: 0, capped: true });
    await search('ещё один');
    await sequelize.query(
      `INSERT INTO artists (name, slug, source, external_id, created_at, updated_at)
       VALUES ('Zed', 'zed', 'jamendo', '999', now(), now())`,
    );
    expect((await request(app).get('/api/artists/zed')).status).toBe(200);
    expect(web.state.api).toHaveLength(calls);
    expect(await jamendoTracks()).toBe(total);
    expect(logs.filter((m) => m.includes('JAMENDO_MAX_TRACKS'))).toHaveLength(1);
  });

  it('сбой Jamendo не ломает поиск и не остаётся в кэше', async () => {
    const failing = vi.fn(async () => new Response('{}', { status: 403 })) as unknown as typeof fetch;
    configureJamendoLive({
      client: new JamendoClient({ clientId: 'K', fetch: failing, minIntervalMs: 0, maxRetries: 0 }),
      sequelize,
      storage: temp.storage,
    });
    const res = await search('northern');
    expect(res.status).toBe(200);
    expect(res.body.meta.jamendo.imported).toBe(0);
    enable();
    const retry = await search('northern');
    expect(retry.body.meta.jamendo.queried).toBe(true);
    expect(retry.body.meta.jamendo.imported).toBeGreaterThan(0);
  });
});

describe('страница артиста: догрузка популярного', () => {
  async function jamendoArtist() {
    await sequelize.query(
      `INSERT INTO artists (name, slug, source, external_id, created_at, updated_at)
       VALUES ('Aurora', 'aurora', 'jamendo', '612345', now(), now())`,
    );
  }

  it('у артиста Jamendo < 10 треков: догружает до 30 и отдаёт в ответе', async () => {
    await jamendoArtist();
    const res = await request(app).get('/api/artists/aurora');
    expect(res.status).toBe(200);
    expect(res.body.data.topTracks.length).toBeGreaterThanOrEqual(2);
    const url = web.state.api.find((u) => u.pathname.startsWith('/v3.0/tracks'))!;
    expect(url.searchParams.get('artist_id')).toBe('612345');
    expect(url.searchParams.get('limit')).toBe('30');
    const calls = web.state.api.length;
    await request(app).get('/api/artists/aurora');
    expect(web.state.api).toHaveLength(calls);
  });

  it('таймаут: локальный ответ, импорт заканчивается в фоне', async () => {
    await jamendoArtist();
    let release!: () => void;
    web.state.gate = new Promise<void>((r) => (release = r));
    enable({ timeoutMs: 50 });
    const res = await request(app).get('/api/artists/aurora');
    expect(res.status).toBe(200);
    expect(res.body.data.topTracks).toEqual([]);
    release();
    await settleJamendoLive();
    expect(await jamendoTracks()).toBeGreaterThan(0);
  });

  it('локальный артист не трогает Jamendo', async () => {
    await makeArtist({ name: 'Local', slug: 'local' });
    const res = await request(app).get('/api/artists/local');
    expect(res.status).toBe(200);
    expect(web.state.api).toHaveLength(0);
  });
});
