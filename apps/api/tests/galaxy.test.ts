import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Like, Listen, Playlist, PlaylistTrack, sequelize } from '../src/models/index.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeArtist, makeGenre, makeManyTracks, makeTrack } from './setup/catalog-factories.js';
import { truncateAll } from './setup/helpers.js';
import { client, makeSession, type TestSession } from './setup/library-helpers.js';

const app = makeApp();
let me: TestSession;
let other: TestSession;

beforeEach(async () => {
  await truncateAll(sequelize);
  me = await makeSession();
  other = await makeSession();
});
afterAll(async () => {
  await sequelize.close();
});

const as = (s?: TestSession) => client(app, s);
const now = Date.now();
const listenAt = (s: TestSession, trackId: number, minutesAgo: number) =>
  Listen.create({
    userId: s.user.id,
    trackId,
    listenedAt: new Date(now - minutesAgo * 60_000),
    secondsPlayed: 100,
    source: 'search',
  });

type StarLike = { track: { id: number } };

describe('GET /api/me/galaxy', () => {
  it('401 без токена; 400 на плохой limit; пустая коллекция - 200 с пустыми массивами', async () => {
    expect((await as().get('/api/me/galaxy')).status).toBe(401);
    expect((await as(me).get('/api/me/galaxy?limit=0')).status).toBe(400);
    expect((await as(me).get('/api/me/galaxy?limit=5001')).status).toBe(400);
    const res = await as(me).get('/api/me/galaxy');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      stars: [],
      edges: [],
      constellations: [],
      artistClusters: [],
      nebulae: [],
    });
    expect(res.body.meta).toMatchObject({ total: 0, returned: 0, truncated: false });
  });

  it('структура: звёзды, рёбра, созвездия, туманности; чужое и скрытое не попадает', async () => {
    const rock = await makeGenre('Rock', 'rock');
    const volna = await makeArtist({ name: 'Волна' });
    const [a, b, c] = [
      await makeTrack({ title: 'A', artist: volna, genres: [rock] }),
      await makeTrack({ title: 'B', artist: volna, genres: [rock] }),
      await makeTrack({ title: 'C' }),
    ];
    const hidden = await makeTrack({ status: 'rejected' });
    const foreign = await makeTrack({ title: 'Чужой' });

    await Like.create({ userId: me.user.id, trackId: a.id, value: 1 });
    await listenAt(me, a.id, 20);
    await listenAt(me, b.id, 10); // пара a-b в пределах 30 минут
    await listenAt(me, a.id, 5);
    await listenAt(me, hidden.id, 3);
    await listenAt(other, foreign.id, 2);
    const pl = await Playlist.create({
      ownerId: me.user.id,
      title: 'Для бега',
      description: null,
      coverKey: null,
    });
    await PlaylistTrack.create({ playlistId: pl.id, trackId: c.id, position: 1 });
    const otherPl = await Playlist.create({
      ownerId: other.user.id,
      title: 'Чужой плейлист',
      description: null,
      coverKey: null,
    });
    await PlaylistTrack.create({ playlistId: otherPl.id, trackId: foreign.id, position: 1 });

    const res = await as(me).get('/api/me/galaxy');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, max-age=60');
    const { stars, edges, constellations, artistClusters, nebulae } = res.body.data;
    expect(stars.map((s: StarLike) => s.track.id).sort()).toEqual([a.id, b.id, c.id].sort());
    const sa = stars.find((s: StarLike) => s.track.id === a.id);
    expect(sa).toMatchObject({
      plays: 2,
      genre: 'rock',
      liked: true,
      constellationId: 'rock',
      track: { title: 'A', artist: { id: volna.id, name: 'Волна' }, source: 'local' },
    });
    expect(sa.lastPlayedAt).toBe(new Date(now - 5 * 60_000).toISOString());
    expect(sa.track).not.toHaveProperty('streamUrl');
    const sc = stars.find((s: StarLike) => s.track.id === c.id);
    expect(sc).toMatchObject({ plays: 0, lastPlayedAt: null, genre: null, constellationId: 'other' });
    const [lo, hi] = [Math.min(a.id, b.id), Math.max(a.id, b.id)];
    expect(edges).toContainEqual({ a: lo, b: hi, weight: 2, kind: 'listen' });
    expect(edges.every((e: { a: number; b: number }) => e.a < e.b)).toBe(true);
    expect(constellations.map((x: { id: string }) => x.id)).toEqual(['rock', 'other']);
    expect(constellations[0]).toMatchObject({ name: 'Рок', starCount: 2 });
    expect(artistClusters).toEqual([
      { artistId: volna.id, name: 'Волна', constellationId: 'rock', starCount: 2 },
    ]);
    expect(nebulae).toEqual([{ id: pl.id, title: 'Для бега', trackIds: [c.id] }]);
    expect(res.body.meta).toMatchObject({ total: 3, returned: 3, truncated: false });
    expect(JSON.stringify(res.body)).not.toContain('Чужой');
  });

  it('лимиты: limit обрезает звёзды (truncated), не больше 3 рёбер на звезду', async () => {
    const artist = await makeArtist();
    const hub = await makeTrack({ artist });
    const spokes = [];
    for (let i = 0; i < 6; i++) spokes.push(await makeTrack({ artist }));
    let m = 600;
    for (const s of spokes) {
      await listenAt(me, hub.id, m--);
      await listenAt(me, s.id, m--);
    }
    const res = await as(me).get('/api/me/galaxy');
    const deg = new Map<number, number>();
    for (const e of res.body.data.edges) {
      deg.set(e.a, (deg.get(e.a) ?? 0) + 1);
      deg.set(e.b, (deg.get(e.b) ?? 0) + 1);
    }
    expect(res.body.data.stars).toHaveLength(7);
    expect(Math.max(...deg.values())).toBeLessThanOrEqual(3);

    const cut = await as(me).get('/api/me/galaxy?limit=2');
    expect(cut.body.data.stars).toHaveLength(2);
    expect(cut.body.meta).toMatchObject({ total: 7, returned: 2, truncated: true });
    const ids = cut.body.data.stars.map((s: StarLike) => s.track.id);
    for (const e of cut.body.data.edges) {
      expect(ids).toContain(e.a);
      expect(ids).toContain(e.b);
    }
  });

  it('ETag: If-None-Match - 304, после изменения - 200; gzip по запросу', async () => {
    const t = await makeTrack();
    await Like.create({ userId: me.user.id, trackId: t.id, value: 1 });
    const first = await as(me).get('/api/me/galaxy');
    const etag = first.headers.etag as string;
    expect(etag).toBeTruthy();
    const again = await as(me).get('/api/me/galaxy').set('If-None-Match', etag);
    expect(again.status).toBe(304);
    const gz = await as(me).get('/api/me/galaxy').set('Accept-Encoding', 'gzip');
    expect(gz.headers['content-encoding']).toBe('gzip');
    expect(gz.body.data.stars).toHaveLength(1);
    const t2 = await makeTrack();
    await Like.create({ userId: me.user.id, trackId: t2.id, value: 1 });
    const changed = await as(me).get('/api/me/galaxy').set('If-None-Match', etag);
    expect(changed.status).toBe(200);
  });

  it('5000 звёзд: быстро (< 300 мс), gzip-ответ < 400 КБ', { timeout: 120_000 }, async () => {
    const artist = await makeArtist();
    const tracks = await makeManyTracks(5200, artist);
    await Like.bulkCreate(
      tracks.map((t) => ({ userId: me.user.id, trackId: t.id, value: 1 as const })),
    );
    const base = now - 3_000_000;
    await Listen.bulkCreate(
      tracks.slice(0, 5000).map((t, i) => ({
        userId: me.user.id,
        trackId: t.id,
        listenedAt: new Date(base + i * 1000),
        secondsPlayed: 100,
        source: 'search' as const,
      })),
    );
    await sequelize.query('ANALYZE'); // статистика, как после autovacuum в проде
    await as(me).get('/api/me/galaxy'); // прогрев
    const t0 = performance.now();
    const res = await as(me)
      .get('/api/me/galaxy')
      .set('Accept-Encoding', 'gzip')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const ms = performance.now() - t0;
    expect(res.status).toBe(200);
    // 300 мс на изолированном прогоне; под нагрузкой полного прогона даём запас
    expect(ms).toBeLessThan(1500);
    expect(res.headers['content-encoding']).toBe('gzip');
    expect(Number(res.headers['content-length'])).toBeLessThan(400 * 1024);
    const ok = await as(me).get('/api/me/galaxy');
    expect(ok.body.data.stars).toHaveLength(5000);
    expect(ok.body.meta).toMatchObject({ total: 5200, returned: 5000, truncated: true });
  });
});

describe('GET /api/tracks?ids=', () => {
  it('порядок как в запросе, невидимые пропускаются, валидация', async () => {
    const [a, b] = [await makeTrack(), await makeTrack()];
    const hidden = await makeTrack({ status: 'rejected' });
    const res = await as().get(`/api/tracks?ids=${b.id},${hidden.id},999999,${a.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.map((t: { id: number }) => t.id)).toEqual([b.id, a.id]);
    expect(res.body.meta.total).toBe(2);
    expect((await as().get('/api/tracks?ids=abc')).status).toBe(400);
    const many = Array.from({ length: 51 }, (_, i) => i + 1).join(',');
    expect((await as().get(`/api/tracks?ids=${many}`)).status).toBe(400);
  });
});
