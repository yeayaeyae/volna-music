import type { Transaction } from 'sequelize';
import { QueryTypes } from 'sequelize';
import {
  GEO_CONSENT_VERSION,
  GEO_MAX_ACCURACY_M,
  GEO_MAX_PLACES,
  GEO_PRECISION_LENGTH,
  coarsen,
  distanceM,
  geohashDecode,
  geohashWithNeighbors,
  prefixLengthForZoom,
  type GeoHomeZoneDto,
  type GeoPlaceDto,
  type GeoPoint,
  type GeoPrecision,
  type GeoSettingsBody,
  type GeoSettingsDto,
  type ListenResponse,
} from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { sequelize } from '../models/index.js';
import { loadTracks } from './catalog-mapper.js';
import { offsetOf, select, selectTotal, trackVisible } from './catalog-sql.js';

const q = (sql: string, replacements: Record<string, unknown>, transaction?: Transaction) =>
  sequelize.query(sql, { replacements, type: QueryTypes.SELECT, ...(transaction ? { transaction } : {}) });

interface SettingsRow {
  enabled: boolean;
  precision_level: GeoPrecision;
  consent_version: string | null;
  consent_at: Date | null;
}
interface ZoneRow {
  lat: string;
  lng: string;
  radius_m: number;
}

async function loadSettings(userId: number, t?: Transaction) {
  const [row] = (await q('SELECT * FROM user_geo_settings WHERE user_id = :userId', { userId }, t)) as SettingsRow[];
  return row ?? null;
}
async function loadZones(userId: number, t?: Transaction) {
  const rows = (await q(
    'SELECT lat, lng, radius_m FROM geo_home_zones WHERE user_id = :userId ORDER BY id',
    { userId },
    t,
  )) as ZoneRow[];
  return rows.map((z): GeoHomeZoneDto => ({ lat: Number(z.lat), lng: Number(z.lng), radiusM: z.radius_m }));
}
const inZone = (zones: GeoHomeZoneDto[], p: { lat: number; lng: number }) =>
  zones.some((z) => distanceM(z.lat, z.lng, p.lat, p.lng) <= z.radiusM);

function toDto(s: SettingsRow | null, homeZones: GeoHomeZoneDto[]): GeoSettingsDto {
  return {
    enabled: s?.enabled ?? false,
    precision: s?.precision_level ?? 'precise',
    consentVersion: s?.consent_version ?? null,
    consentAt: s?.consent_at ? new Date(s.consent_at).toISOString() : null,
    homeZones,
    currentConsentVersion: GEO_CONSENT_VERSION,
  };
}

export async function getGeoSettings(userId: number): Promise<GeoSettingsDto> {
  return toDto(await loadSettings(userId), await loadZones(userId));
}

export async function putGeoSettings(userId: number, body: GeoSettingsBody): Promise<GeoSettingsDto> {
  if (body.enabled && body.consentVersion !== GEO_CONSENT_VERSION) {
    throw new HttpError(409, 'GEO_CONSENT_OUTDATED', 'Версия согласия устарела или не передана');
  }
  await sequelize.transaction(async (transaction) => {
    const prev = await loadSettings(userId, transaction);
    const keepConsent = Boolean(prev?.enabled && body.enabled);
    await sequelize.query(
      `INSERT INTO user_geo_settings (user_id, enabled, precision_level, consent_version, consent_at)
       VALUES (:userId, :enabled, :precision, :version, :consentAt)
       ON CONFLICT (user_id) DO UPDATE SET enabled = :enabled, precision_level = :precision,
         consent_version = COALESCE(:version, user_geo_settings.consent_version),
         consent_at = CASE WHEN :keep THEN user_geo_settings.consent_at ELSE :consentAt END, updated_at = now()`,
      {
        replacements: {
          userId,
          enabled: body.enabled,
          precision: body.precision,
          version: body.enabled ? GEO_CONSENT_VERSION : null,
          consentAt: body.enabled ? new Date() : null,
          keep: keepConsent,
        },
        transaction,
      },
    );
    await sequelize.query('DELETE FROM geo_home_zones WHERE user_id = :userId', { replacements: { userId }, transaction });
    for (const z of body.homeZones) {
      const c = coarsen(z.lat, z.lng, 7);
      await sequelize.query(
        'INSERT INTO geo_home_zones (user_id, geohash, lat, lng, radius_m) VALUES (:userId, :g, :lat, :lng, :r)',
        { replacements: { userId, g: c.geohash, lat: c.lat, lng: c.lng, r: z.radiusM }, transaction },
      );
    }
  });
  return getGeoSettings(userId);
}

/**
 * Вызывается из recordListen внутри его транзакции. Координаты при `enabled = false` не читаются.
 * Исходные lat/lng не сохраняются: в БД уходит центр ячейки.
 */
export async function recordGeoForListen(
  t: Transaction,
  args: { userId: number; trackId: number; listenId: number | null; counted: boolean; geo: GeoPoint },
): Promise<Pick<ListenResponse, 'geoRecorded' | 'geoSkipped'>> {
  const { userId, trackId, listenId, counted, geo } = args;
  const s = await loadSettings(userId, t);
  if (!s?.enabled) return { geoRecorded: false, geoSkipped: 'disabled' };
  if (!counted || listenId === null) return { geoRecorded: false, geoSkipped: 'not_counted' };
  if (geo.accuracy !== undefined && geo.accuracy > GEO_MAX_ACCURACY_M) {
    return { geoRecorded: false, geoSkipped: 'low_accuracy' };
  }
  const c = coarsen(geo.lat, geo.lng, GEO_PRECISION_LENGTH[s.precision_level]);
  const zones = await loadZones(userId, t);
  if (inZone(zones, geo) || inZone(zones, c)) return { geoRecorded: false, geoSkipped: 'home_zone' };
  await sequelize.query(
    `INSERT INTO listen_geo (listen_id, user_id, track_id, listened_at, geohash, lat, lng)
     VALUES (:listenId, :userId, :trackId, clock_timestamp(), :g, :lat, :lng)`,
    { replacements: { listenId, userId, trackId, g: c.geohash, lat: c.lat, lng: c.lng }, transaction: t },
  );
  return { geoRecorded: true };
}

export async function getGeoClusters(
  userId: number,
  p: {
    bbox: { minLng: number; minLat: number; maxLng: number; maxLat: number };
    zoom: number;
    from?: string | undefined;
    to?: string | undefined;
  },
) {
  const len = prefixLengthForZoom(p.zoom);
  const r = { userId, len, ...p.bbox, from: p.from ?? null, to: p.to ?? null };
  const period = `AND (CAST(:from AS timestamptz) IS NULL OR g.listened_at >= CAST(:from AS timestamptz))
        AND (CAST(:to AS timestamptz) IS NULL OR g.listened_at < CAST(:to AS timestamptz))`;
  const rows = await select<{ prefix: string; listen_count: number; track_count: number; last: Date }>(
    `SELECT left(g.geohash, :len) AS prefix, count(*)::int AS listen_count,
            count(DISTINCT g.track_id)::int AS track_count, max(g.listened_at) AS last
       FROM listen_geo g JOIN tracks t ON t.id = g.track_id
      WHERE g.user_id = :userId AND g.lat BETWEEN :minLat AND :maxLat AND g.lng BETWEEN :minLng AND :maxLng
        ${period} AND ${trackVisible('t')}
      GROUP BY 1 ORDER BY listen_count DESC, prefix LIMIT ${GEO_MAX_PLACES + 1}`,
    r,
  );
  const truncated = rows.length > GEO_MAX_PLACES;
  const page = rows.slice(0, GEO_MAX_PLACES);
  const tops = page.length
    ? await select<{ prefix: string; id: number; title: string; artist_name: string | null; cnt: number }>(
        `SELECT * FROM (
           SELECT left(g.geohash, :len) AS prefix, t.id, t.title, count(*)::int AS cnt,
                  (SELECT a.name FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
                    WHERE ta.track_id = t.id AND ta.role = 'main' ORDER BY a.id LIMIT 1) AS artist_name,
                  row_number() OVER (PARTITION BY left(g.geohash, :len) ORDER BY count(*) DESC, t.id) AS rn
             FROM listen_geo g JOIN tracks t ON t.id = g.track_id
            WHERE g.user_id = :userId AND left(g.geohash, :len) IN (:prefixes)
              ${period} AND ${trackVisible('t')}
            GROUP BY 1, t.id, t.title) x WHERE rn <= 3 ORDER BY prefix, rn`,
        { ...r, prefixes: page.map((x) => x.prefix) },
      )
    : [];
  const places: GeoPlaceDto[] = page.map((row) => {
    const c = geohashDecode(row.prefix);
    return {
      geohash: row.prefix,
      lat: Number(c.lat.toFixed(6)),
      lng: Number(c.lng.toFixed(6)),
      listenCount: row.listen_count,
      trackCount: row.track_count,
      lastListenedAt: new Date(row.last).toISOString(),
      topTracks: tops
        .filter((x) => x.prefix === row.prefix)
        .map((x) => ({ id: x.id, title: x.title, artistName: x.artist_name ?? '', count: x.cnt })),
    };
  });
  return { places, meta: { zoom: p.zoom, prefixLength: len, truncated } };
}

export async function getGeoPlaceTracks(
  userId: number,
  p: { geohash: string; from?: string | undefined; to?: string | undefined; page: number; limit: number },
) {
  const where = `FROM listen_geo g JOIN tracks t ON t.id = g.track_id
     WHERE g.user_id = :userId AND g.geohash LIKE :like
       AND (CAST(:from AS timestamptz) IS NULL OR g.listened_at >= CAST(:from AS timestamptz))
       AND (CAST(:to AS timestamptz) IS NULL OR g.listened_at < CAST(:to AS timestamptz))
       AND ${trackVisible('t')}`;
  const r = { userId, like: `${p.geohash}%`, from: p.from ?? null, to: p.to ?? null };
  const total = await selectTotal(`SELECT count(DISTINCT g.track_id)::int AS total ${where}`, r);
  const rows = await select<{ track_id: number; cnt: number; last: Date }>(
    `SELECT g.track_id, count(*)::int AS cnt, max(g.listened_at) AS last ${where}
      GROUP BY g.track_id ORDER BY cnt DESC, g.track_id LIMIT :limit OFFSET :offset`,
    { ...r, limit: p.limit, offset: offsetOf(p.page, p.limit) },
  );
  const tracks = new Map((await loadTracks(rows.map((x) => x.track_id))).map((x) => [x.id, x]));
  const data = rows.flatMap((x) => {
    const track = tracks.get(x.track_id);
    return track ? [{ track, listenCount: x.cnt, lastListenedAt: new Date(x.last).toISOString() }] : [];
  });
  return { data, meta: { page: p.page, limit: p.limit, total } };
}

const NEARBY_COOLDOWN_MS = Number(process.env.GEO_NEARBY_COOLDOWN_HOURS ?? 6) * 3_600_000;
const NEARBY_MIN_LISTENS = 3;
const lastHint = new Map<number, number>();
const lastExport = new Map<number, number>();
/** Для тестов. */
export function resetGeoLimits(): void {
  lastHint.clear();
  lastExport.clear();
}

export async function getGeoNearby(userId: number, point: { lat: number; lng: number }) {
  const s = await loadSettings(userId);
  if (!s?.enabled) throw new HttpError(409, 'GEO_DISABLED', 'Гео-память выключена');
  const at = lastHint.get(userId);
  if (at !== undefined && Date.now() - at < NEARBY_COOLDOWN_MS) return null;
  if (inZone(await loadZones(userId), point)) return null;
  const len = GEO_PRECISION_LENGTH[s.precision_level];
  const cell = coarsen(point.lat, point.lng, len);
  const month = new Date().toISOString().slice(0, 7);
  const ym = "to_char(g.listened_at AT TIME ZONE 'UTC', 'YYYY-MM')";
  const base = `FROM listen_geo g JOIN tracks t ON t.id = g.track_id
     WHERE g.user_id = :userId AND left(g.geohash, :len) IN (:cells) AND ${trackVisible('t')}`;
  const r = { userId, len, cells: geohashWithNeighbors(point.lat, point.lng, len), month };
  const total = await selectTotal(`SELECT count(*)::int AS total ${base}`, r);
  if (total < NEARBY_MIN_LISTENS) return null;
  const [best] = await select<{ m: string; cnt: number }>(
    `SELECT ${ym} AS m, count(*)::int AS cnt ${base} AND ${ym} <> :month GROUP BY 1 ORDER BY cnt DESC, m DESC LIMIT 1`,
    r,
  );
  if (!best) return null;
  const top = await select<{ track_id: number }>(
    `SELECT g.track_id ${base} AND ${ym} = :m GROUP BY g.track_id ORDER BY count(*) DESC, g.track_id LIMIT 3`,
    { ...r, m: best.m },
  );
  const tracks = await loadTracks(top.map((x) => x.track_id));
  lastHint.set(userId, Date.now());
  return {
    place: { geohash: cell.geohash, lat: cell.lat, lng: cell.lng },
    memory: { month: best.m, listenCount: best.cnt, tracks },
  };
}

/** «Выключить и стереть всё»: записи, домашние зоны, согласие. Идемпотентно. */
export async function eraseGeoMemory(userId: number): Promise<void> {
  await sequelize.transaction(async (transaction) => {
    const rp = { replacements: { userId }, transaction };
    await sequelize.query('DELETE FROM listen_geo WHERE user_id = :userId', rp);
    await sequelize.query('DELETE FROM geo_home_zones WHERE user_id = :userId', rp);
    await sequelize.query(
      `UPDATE user_geo_settings SET enabled = false, consent_version = NULL, consent_at = NULL, updated_at = now()
        WHERE user_id = :userId`,
      rp,
    );
  });
  lastHint.delete(userId);
}

export async function exportGeoMemory(userId: number) {
  if (process.env.NODE_ENV !== 'test') {
    const at = lastExport.get(userId);
    if (at !== undefined && Date.now() - at < 60_000) {
      throw new HttpError(429, 'RATE_LIMITED', 'Экспорт доступен раз в минуту');
    }
    lastExport.set(userId, Date.now());
  }
  const rows = await select<{ listened_at: Date; track_id: number; geohash: string; lat: string; lng: string }>(
    'SELECT listened_at, track_id, geohash, lat, lng FROM listen_geo WHERE user_id = :userId ORDER BY listened_at, listen_id',
    { userId },
  );
  const settings = await getGeoSettings(userId);
  return {
    exportedAt: new Date().toISOString(),
    settings,
    homeZones: settings.homeZones,
    records: rows.map((x) => ({
      listenedAt: new Date(x.listened_at).toISOString(),
      trackId: x.track_id,
      geohash: x.geohash,
      lat: Number(x.lat),
      lng: Number(x.lng),
      precision: x.geohash.length === 7 ? 'precise' : 'approx',
    })),
  };
}
