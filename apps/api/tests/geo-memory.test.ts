import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GEO_CONSENT_VERSION, coarsen, geohashEncode, geohashWithNeighbors } from '@volna/shared';
import { redactUrl } from '../src/media/redact.js';
import { Listen, ListenGeo, sequelize } from '../src/models/index.js';
import { resetGeoLimits } from '../src/services/geo.service.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeTrack } from './setup/catalog-factories.js';
import { truncateAll } from './setup/helpers.js';
import { client, makeSession, type TestSession } from './setup/library-helpers.js';

const app = makeApp();
let me: TestSession;
let other: TestSession;
const as = (s?: TestSession) => client(app, s);

// Казань (центр) и точка в ~15 км
const HOME = { lat: 55.7961, lng: 49.1089 };
const FAR = { lat: 55.93, lng: 49.3 };

beforeEach(async () => {
  await truncateAll(sequelize);
  resetGeoLimits();
  me = await makeSession();
  other = await makeSession();
});
afterAll(async () => {
  await sequelize.close();
});

const enable = (s: TestSession, extra: Record<string, unknown> = {}) =>
  as(s)
    .put('/api/me/geo-memory/settings')
    .send({ enabled: true, precision: 'precise', consentVersion: GEO_CONSENT_VERSION, homeZones: [], ...extra });

async function listen(s: TestSession, trackId: number, geo?: Record<string, unknown>, seconds = 40) {
  seq++;
  return as(s)
    .post(`/api/tracks/${trackId}/listen`)
    .send({ secondsPlayed: seconds, source: 'search', ...(geo ? { geo } : {}) });
}
/** Запись гео-памяти напрямую (с нужной датой), минуя listen. */
async function seed(s: TestSession, trackId: number, p: { lat: number; lng: number }, at: Date, len = 7) {
  const l = await Listen.create({ userId: s.user.id, trackId, listenedAt: at, secondsPlayed: 40, source: 'search' });
  const c = coarsen(p.lat, p.lng, len);
  await ListenGeo.create({ listenId: l.id, userId: s.user.id, trackId, listenedAt: at, ...c });
}
const BBOX = '49,55,50,56';

describe('настройки', () => {
  it('401; по умолчанию выключено; включение требует актуального согласия', async () => {
    expect((await as().get('/api/me/geo-memory/settings')).status).toBe(401);
    const def = await as(me).get('/api/me/geo-memory/settings');
    expect(def.body.data).toMatchObject({ enabled: false, consentVersion: null, homeZones: [] });
    const bad = await enable(me, { consentVersion: 'old' });
    expect(bad.status).toBe(409);
    expect(bad.body.error.code).toBe('GEO_CONSENT_OUTDATED');
    expect((await as(me).put('/api/me/geo-memory/settings').send({ enabled: 'x' })).status).toBe(400);
    const ok = await enable(me, { homeZones: [{ ...HOME, radiusM: 300 }] });
    expect(ok.status).toBe(200);
    expect(ok.body.data.enabled).toBe(true);
    expect(ok.body.data.consentAt).not.toBeNull();
    expect(ok.body.data.homeZones).toHaveLength(1);
    expect(ok.body.data.homeZones[0].lat).not.toBe(HOME.lat); // огрублено до центра ячейки
  });
});

describe('listen + geo', () => {
  it('выключено: ничего не пишется, geoSkipped=disabled', async () => {
    const t = await makeTrack();
    const res = await listen(me, t.id, HOME);
    expect(res.body.data).toMatchObject({ counted: true, geoRecorded: false, geoSkipped: 'disabled' });
    expect(await ListenGeo.count()).toBe(0);
    // выключили после включения - тоже не пишется
    await enable(me);
    await as(me)
      .put('/api/me/geo-memory/settings')
      .send({ enabled: false, precision: 'precise' });
    const t2 = await makeTrack();
    expect((await listen(me, t2.id, HOME)).body.data.geoSkipped).toBe('disabled');
    expect(await ListenGeo.count()).toBe(0);
  });

  it('без geo ответ прежний; 400 на неверные координаты и лишние поля', async () => {
    const t = await makeTrack();
    const res = await listen(me, t.id);
    expect(res.body.data).toEqual({ recorded: true, counted: true });
    const t2 = await makeTrack();
    expect((await listen(me, t2.id, { lat: 91, lng: 0 })).status).toBe(400);
    expect((await listen(me, t2.id, { lat: 1, lng: 1, extra: 1 })).status).toBe(400);
  });

  it('огрубление: хранится центр ячейки geohash 7 / 6, исходной точки нет', async () => {
    await enable(me);
    const t = await makeTrack();
    const res = await listen(me, t.id, { ...HOME, accuracy: 35 });
    expect(res.body.data).toMatchObject({ recorded: true, counted: true, geoRecorded: true });
    const row = (await ListenGeo.findOne({ raw: true }))!;
    expect(row.geohash).toBe(geohashEncode(HOME.lat, HOME.lng, 7));
    expect(Number(row.lat)).not.toBe(HOME.lat);
    expect(Math.abs(Number(row.lat) - HOME.lat)).toBeLessThan(0.002);
    expect(Number(row.lat)).not.toBe(HOME.lat);
    expect(Number(row.lng)).not.toBe(HOME.lng);

    const rr = await as(me)
      .put('/api/me/geo-memory/settings')
      .send({ enabled: true, precision: 'approx', consentVersion: GEO_CONSENT_VERSION });
    expect(rr.status).toBe(200);
    const t2 = await makeTrack();
    await listen(me, t2.id, HOME);
    const rows = await ListenGeo.findAll({ where: { trackId: t2.id }, raw: true });
    expect(rows[0]!.geohash).toHaveLength(6);
  });

  it('не засчитанное прослушивание и плохая точность не пишутся', async () => {
    await enable(me);
    const t = await makeTrack();
    const short = await listen(me, t.id, HOME, 5);
    expect(short.body.data).toMatchObject({ counted: false, geoRecorded: false, geoSkipped: 'not_counted' });
    const t2 = await makeTrack();
    const bad = await listen(me, t2.id, { ...HOME, accuracy: 5000 });
    expect(bad.body.data.geoSkipped).toBe('low_accuracy');
    expect(await ListenGeo.count()).toBe(0);
  });

  it('домашняя зона: запись пропускается', async () => {
    await enable(me, { homeZones: [{ ...HOME, radiusM: 500 }] });
    const t = await makeTrack();
    const t2 = await makeTrack();
    expect((await listen(me, t.id, HOME)).body.data.geoSkipped).toBe('home_zone');
    expect((await listen(me, t2.id, FAR)).body.data.geoRecorded).toBe(true);
    expect(await ListenGeo.count()).toBe(1);
  });
});

describe('чтение, приватность', () => {
  it('кластеры по зуму, только свои, bbox и период', async () => {
    const [a, b, c] = [await makeTrack({ title: 'A' }), await makeTrack({ title: 'B' }), await makeTrack({ title: 'C' })];
    const d1 = new Date('2026-05-10T10:00:00Z');
    await seed(me, a.id, HOME, d1);
    await seed(me, a.id, HOME, new Date('2026-05-11T10:00:00Z'));
    await seed(me, b.id, HOME, new Date('2026-06-01T10:00:00Z'));
    await seed(me, c.id, FAR, new Date('2026-06-02T10:00:00Z'));
    await seed(other, c.id, HOME, d1);

    expect((await as().get(`/api/me/geo-memory?bbox=${BBOX}`)).status).toBe(401);
    expect((await as(me).get('/api/me/geo-memory?bbox=1,2,3')).status).toBe(400);
    expect((await as(me).get(`/api/me/geo-memory?bbox=${BBOX}&zoom=30`)).status).toBe(400);

    const wide = await as(me).get(`/api/me/geo-memory?bbox=${BBOX}&zoom=8`);
    expect(wide.body.meta).toMatchObject({ prefixLength: 4, truncated: false });
    const total = wide.body.data.places.reduce((n: number, p: { listenCount: number }) => n + p.listenCount, 0);
    expect(total).toBe(4); // чужая запись не попала
    const fine = await as(me).get(`/api/me/geo-memory?bbox=${BBOX}&zoom=16`);
    expect(fine.body.data.places[0]).toMatchObject({ listenCount: 3, trackCount: 2 });
    expect(fine.body.data.places[0].geohash).toHaveLength(7);
    expect(fine.body.data.places[0].topTracks[0]).toMatchObject({ id: a.id, title: 'A', count: 2 });
    expect(fine.headers['cache-control']).toContain('no-store');

    const period = await as(me).get(`/api/me/geo-memory?bbox=${BBOX}&zoom=16&from=2026-06-01T00:00:00Z`);
    expect(period.body.data.places.reduce((n: number, p: { listenCount: number }) => n + p.listenCount, 0)).toBe(2);
    const empty = await as(me).get('/api/me/geo-memory?bbox=0,0,1,1&zoom=10');
    expect(empty.body.data.places).toEqual([]);

    const gh = geohashEncode(HOME.lat, HOME.lng, 7);
    const place = await as(me).get(`/api/me/geo-memory/place?geohash=${gh}`);
    expect(place.body.meta.total).toBe(2);
    expect(place.body.data[0]).toMatchObject({ listenCount: 2, track: { id: a.id } });
    expect((await as(me).get('/api/me/geo-memory/place?geohash=ABC')).status).toBe(400);
    const theirs = await as(other).get(`/api/me/geo-memory/place?geohash=${gh}`);
    expect(theirs.body.data).toHaveLength(1);
    expect(theirs.body.data[0].track.id).toBe(c.id);
  });

  it('nearby: 409 при выключенном; подсказка при >=3 прослушиваниях; лимит раз в N часов', async () => {
    const q = `lat=${HOME.lat}&lng=${HOME.lng}`;
    const off = await as(me).get(`/api/me/geo-memory/nearby?${q}`);
    expect(off.status).toBe(409);
    expect(off.body.error.code).toBe('GEO_DISABLED');
    expect((await as(me).get('/api/me/geo-memory/nearby?lat=abc&lng=1')).status).toBe(400);

    await enable(me);
    expect((await as(me).get(`/api/me/geo-memory/nearby?${q}`)).body.data).toBeNull();
    const t = await makeTrack();
    // соседняя ячейка тоже считается
    const [neighbor] = geohashWithNeighbors(HOME.lat, HOME.lng, 7).filter((h) => h !== geohashEncode(HOME.lat, HOME.lng, 7));
    expect(neighbor).toBeDefined();
    for (let i = 0; i < 3; i++) await seed(me, t.id, HOME, new Date(`2025-03-0${i + 1}T10:00:00Z`));
    const hint = await as(me).get(`/api/me/geo-memory/nearby?${q}`);
    expect(hint.body.data.memory).toMatchObject({ month: '2025-03', listenCount: 3 });
    expect(hint.body.data.memory.tracks[0].id).toBe(t.id);
    // повторно - тишина (cooldown)
    expect((await as(me).get(`/api/me/geo-memory/nearby?${q}`)).body.data).toBeNull();
    // чужому - ничего
    await enable(other);
    expect((await as(other).get(`/api/me/geo-memory/nearby?${q}`)).body.data).toBeNull();
  });
});

describe('экспорт и удаление', () => {
  it('экспорт содержит только свои записи; DELETE стирает всё и выключает', async () => {
    await enable(me, { homeZones: [{ ...FAR, radiusM: 300 }] });
    await enable(other);
    const t = await makeTrack();
    await seed(me, t.id, HOME, new Date('2026-05-10T10:00:00Z'));
    await seed(other, t.id, HOME, new Date('2026-05-10T10:00:00Z'));

    const exp = await as(me).get('/api/me/geo-memory/export');
    expect(exp.status).toBe(200);
    expect(exp.headers['content-disposition']).toContain('volna-geo-memory.json');
    expect(exp.body.records).toHaveLength(1);
    expect(exp.body.records[0]).toMatchObject({ trackId: t.id, precision: 'precise' });
    expect(exp.body.homeZones).toHaveLength(1);
    expect((await as().get('/api/me/geo-memory/export')).status).toBe(401);

    expect((await as(me).delete('/api/me/geo-memory')).status).toBe(204);
    expect((await as(me).delete('/api/me/geo-memory')).status).toBe(204); // идемпотентно
    expect(await ListenGeo.count({ where: { userId: me.user.id } })).toBe(0);
    expect(await ListenGeo.count({ where: { userId: other.user.id } })).toBe(1);
    expect(await Listen.count({ where: { userId: me.user.id } })).toBe(1); // история цела
    const s = await as(me).get('/api/me/geo-memory/settings');
    expect(s.body.data).toMatchObject({ enabled: false, consentVersion: null, homeZones: [] });
    expect((await listen(me, (await makeTrack()).id, HOME)).body.data.geoSkipped).toBe('disabled');
  });
});

describe('логи', () => {
  it('redactUrl скрывает lat/lng в query', () => {
    expect(redactUrl('/api/me/geo-memory/nearby?lat=55.79&lng=49.1')).toBe(
      '/api/me/geo-memory/nearby?lat=[redacted]&lng=[redacted]',
    );
    expect(redactUrl('/api/me/geo-memory?bbox=1,2,3,4&zoom=5')).toBe('/api/me/geo-memory?bbox=1,2,3,4&zoom=5');
  });
});
