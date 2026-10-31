import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryTypes } from 'sequelize';
import { importJamendo } from '../src/integrations/jamendo-import.js';
import { importPopularIfNeeded, POPULAR_TARGET } from '../src/integrations/jamendo-popular.js';
import { JamendoClient } from '../src/integrations/jamendo.js';
import { sequelize } from '../src/models/index.js';
import { webCsp } from '../src/web-static.js';
import { fixture } from './setup/fixtures.js';
import { truncateAll } from './setup/helpers.js';
import { useTempStorage, type TempStorage } from './setup/media-helpers.js';

const EMPTY =
  '{"headers":{"status":"success","code":0,"error_message":"","warnings":"","results_count":0},"results":[]}';

function fakeWeb(failApi = false) {
  const apiUrls: URL[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.jamendo.com') {
      apiUrls.push(url);
      if (failApi) return new Response('{}', { status: 403 });
      const offset = Number(url.searchParams.get('offset'));
      return new Response(offset === 0 ? fixture('tracks-rock-page1.json') : EMPTY, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.hostname === 'usercontent.jamendo.com') {
      return new Response(Uint8Array.from(Buffer.from('jpeg')), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    }
    // аудио скачиваться не должно
    return new Response('unexpected', { status: 500 });
  });
  const fetchImpl = fetchMock as unknown as typeof fetch;
  const client = new JamendoClient({
    clientId: 'SECRET-KEY',
    fetch: fetchImpl,
    minIntervalMs: 0,
    maxRetries: 0,
    sleep: async () => undefined,
  });
  return { apiUrls, fetchMock, fetchImpl, client };
}

const tracksCount = async () =>
  Number(
    (
      (await sequelize.query(`SELECT count(*) AS n FROM tracks WHERE source='jamendo'`, {
        type: QueryTypes.SELECT,
      })) as Array<{ n: string }>
    )[0]!.n,
  );

let temp: TempStorage;
beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
});
afterEach(async () => {
  await temp.cleanup();
});
afterAll(async () => {
  await sequelize.close();
});

describe('импорт популярного', () => {
  it('без тега, сортировка popularity_total, аудио не копируется, повтор идемпотентен', async () => {
    const web = fakeWeb();
    const run = () =>
      importJamendo({
        client: web.client,
        sequelize,
        storage: temp.storage,
        popular: true,
        limit: 60,
        fetch: web.fetchImpl,
      });
    const first = await run();
    expect(first.imported).toBeGreaterThan(0);
    expect(first.audioCopied).toBe(0);
    expect(first.coversCopied).toBeGreaterThan(0);
    const url = web.apiUrls[0]!;
    expect(url.searchParams.has('tags')).toBe(false);
    expect(url.searchParams.get('order')).toBe('popularity_total');
    const calls = web.fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.includes('storage.jamendo.com'))).toBe(false);

    const total = await tracksCount();
    const rows = (await sequelize.query(
      `SELECT count(*) AS n FROM tracks WHERE source='jamendo' AND audio_key IS NULL AND audio_url LIKE 'https://%' AND license LIKE 'CC%' AND attribution <> ''`,
      { type: QueryTypes.SELECT },
    )) as Array<{ n: string }>;
    expect(Number(rows[0]!.n)).toBe(total);

    const second = await run();
    expect(second.imported).toBe(0);
    expect(await tracksCount()).toBe(total);
  });
});

describe('importPopularIfNeeded (ветка bootstrap)', () => {
  it('без ключа ничего не делает и не ходит в сеть', async () => {
    const web = fakeWeb();
    const res = await importPopularIfNeeded({
      clientId: '',
      sequelize,
      storage: temp.storage,
      client: web.client,
    });
    expect(res).toBeNull();
    expect(web.fetchMock).not.toHaveBeenCalled();
  });

  it('импортирует при нехватке треков, второй запуск ничего не дублирует', async () => {
    const web = fakeWeb();
    const opts = {
      clientId: 'SECRET-KEY',
      pauseMs: 0,
      sequelize,
      storage: temp.storage,
      client: web.client,
      fetch: web.fetchImpl,
    };
    const report = await importPopularIfNeeded(opts);
    expect(report?.imported).toBeGreaterThan(0);
    const total = await tracksCount();
    await importPopularIfNeeded(opts);
    expect(await tracksCount()).toBe(total);
  });

  it('при >= 60 jamendo-треков импорт не запускается', async () => {
    await sequelize.query(
      `INSERT INTO artists (name, slug, source, external_id, created_at, updated_at) VALUES ('A','a','jamendo','1',now(),now())`,
    );
    await sequelize.query(
      `INSERT INTO albums (artist_id, title, type, source, external_id, created_at, updated_at)
       SELECT id,'Al','single','jamendo','1',now(),now() FROM artists`,
    );
    await sequelize.query(
      `INSERT INTO tracks (album_id, title, duration_sec, audio_url, status, source, external_id, license, play_count, published_at, created_at, updated_at)
       SELECT (SELECT id FROM albums LIMIT 1), 't'||g, 10, 'https://x.jamendo.com/'||g, 'published', 'jamendo', 'e'||g, 'CC BY 3.0', 0, now(), now(), now()
       FROM generate_series(1, ${POPULAR_TARGET}) g`,
    );
    const web = fakeWeb();
    const res = await importPopularIfNeeded({
      clientId: 'SECRET-KEY',
      pauseMs: 0,
      sequelize,
      storage: temp.storage,
      client: web.client,
    });
    expect(res).toBeNull();
    expect(web.fetchMock).not.toHaveBeenCalled();
  });

  it('ошибка Jamendo только логируется, ключ в логе не светится', async () => {
    const web = fakeWeb(true);
    const logs: string[] = [];
    const res = await importPopularIfNeeded({
      clientId: 'SECRET-KEY',
      pauseMs: 0,
      sequelize,
      storage: temp.storage,
      client: web.client,
      log: (m) => logs.push(m),
    });
    expect(res).toBeNull();
    expect(logs.join('\n')).toMatch(/импорт не выполнен/);
    expect(logs.join('\n')).not.toContain('SECRET-KEY');
  });
});

describe('CSP и Jamendo', () => {
  it('media-src и img-src разрешают *.jamendo.com', () => {
    const csp = webCsp('<html></html>', undefined);
    expect(csp['media-src']).toContain('https://*.jamendo.com');
    expect(csp['img-src']).toContain('https://*.jamendo.com');
    expect(csp['script-src']).not.toContain('https://*.jamendo.com');
  });
});

describe('порядок наполнения на старте', () => {
  const run = async (hasJamendoKey: boolean) => {
    const order: string[] = [];
    const { runSeedSteps } = await import('../src/seed-order.js');
    await runSeedSteps({
      hasJamendoKey,
      jamendo: async () => void order.push('jamendo'),
      safeSeeds: async () => void order.push('safe'),
      demo: async () => void order.push('demo'),
    });
    return order;
  };
  it('с ключом: jamendo, жанры/админ, демо', async () => {
    expect(await run(true)).toEqual(['jamendo', 'safe', 'demo']);
  });
  it('без ключа: жанры/админ, демо', async () => {
    expect(await run(false)).toEqual(['safe', 'demo']);
  });
});
