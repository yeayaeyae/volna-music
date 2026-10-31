import { QueryTypes, type Sequelize } from 'sequelize';
import { coverUrl } from '../lib/urls.js';
import { BUCKETS } from '../media/storage.js';
import type { Storage } from '../media/storage-types.js';
import {
  COVER_EXTENSIONS,
  MAX_COVER_BYTES,
  THUMB_WIDTH,
  downloadToStorage,
  isHttpUrl,
} from './jamendo-files.js';
import { parseJamendoImageRecord, type JamendoClient } from './jamendo.js';

/** Фото артистов и превью обложек: пачки по 50 id на запрос к Jamendo. */
const BATCH = 50;
/** Предохранитель: за один проход не больше стольких записей. */
const MAX_PER_RUN = 500;

export interface EnrichOptions {
  client: JamendoClient;
  sequelize: Sequelize;
  storage: Storage;
  fetch?: typeof fetch;
  log?: (message: string) => void;
}

export interface EnrichReport {
  checked: number;
  copied: number;
  failed: number;
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'ошибка');

/**
 * Фото артистов Jamendo: для артистов (source='jamendo') без avatar_url запрашивает `/artists`
 * пачками, копирует картинку в бакет covers (`jamendo/artists/<id>.<ext>`) и пишет путь в
 * avatar_url. Идемпотентно: артисты с avatar_url не запрашиваются; сбой записи не прерывает пачку.
 * `externalIds` ограничивает проход (после импорта - только затронутые артисты).
 */
export async function syncArtistAvatars(
  options: EnrichOptions & { externalIds?: string[] },
): Promise<EnrichReport> {
  const { client, sequelize, storage } = options;
  const log = options.log ?? (() => undefined);
  const fetchImpl = options.fetch ?? fetch;
  const report: EnrichReport = { checked: 0, copied: 0, failed: 0 };
  if (options.externalIds && options.externalIds.length === 0) return report;

  const rows = await sequelize.query<{ id: number; external_id: string }>(
    `SELECT id, external_id FROM artists
      WHERE source = 'jamendo' AND deleted_at IS NULL AND avatar_url IS NULL
        AND external_id IS NOT NULL
        ${options.externalIds ? 'AND external_id IN (:ids)' : ''}
      ORDER BY id LIMIT ${MAX_PER_RUN}`,
    { type: QueryTypes.SELECT, replacements: { ids: options.externalIds ?? [] } },
  );
  if (rows.length === 0) return report;
  await storage.init([BUCKETS.covers]);
  const byExternal = new Map(rows.map((row) => [row.external_id, row.id]));

  for (const batch of chunks(rows, BATCH)) {
    let results: unknown[];
    try {
      results = await client.getArtists(batch.map((row) => row.external_id));
    } catch (error) {
      log(`Jamendo: фото артистов, пачка не получена (${errorText(error)})`);
      report.failed += batch.length;
      continue;
    }
    for (const raw of results) {
      const record = parseJamendoImageRecord(raw);
      const artistId = record ? byExternal.get(record.id) : undefined;
      if (!record || artistId === undefined) continue;
      report.checked += 1;
      if (!isHttpUrl(record.image)) continue;
      try {
        const { key } = await downloadToStorage({
          fetchImpl,
          storage,
          url: record.image,
          bucket: BUCKETS.covers,
          keyFor: (type) => {
            const ext = COVER_EXTENSIONS[type];
            return ext ? `jamendo/artists/${record.id}.${ext}` : null;
          },
          maxBytes: MAX_COVER_BYTES,
        });
        await sequelize.query(
          `UPDATE artists SET avatar_url = :url, updated_at = now()
            WHERE id = :id AND avatar_url IS NULL`,
          { replacements: { url: coverUrl(key), id: artistId } },
        );
        report.copied += 1;
      } catch (error) {
        report.failed += 1;
        log(`Jamendo: фото артиста ${record.id} не скопировано (${errorText(error)})`);
      }
    }
  }
  return report;
}

/**
 * Превью обложек: для альбомов Jamendo с обложкой, но без cover_thumb_key, берёт картинку
 * шириной 200 px (альбомы: `/albums`, синглы `s<trackId>`: `/tracks`), кладёт в
 * `jamendo/thumb/<external_id>.<ext>` и пишет ключ в cover_thumb_key. Идемпотентно.
 */
export async function syncAlbumThumbs(options: EnrichOptions): Promise<EnrichReport> {
  const { client, sequelize, storage } = options;
  const log = options.log ?? (() => undefined);
  const fetchImpl = options.fetch ?? fetch;
  const report: EnrichReport = { checked: 0, copied: 0, failed: 0 };

  const rows = await sequelize.query<{ id: number; external_id: string }>(
    `SELECT id, external_id FROM albums
      WHERE source = 'jamendo' AND cover_key IS NOT NULL AND cover_thumb_key IS NULL
        AND external_id IS NOT NULL
      ORDER BY id LIMIT ${MAX_PER_RUN}`,
    { type: QueryTypes.SELECT },
  );
  if (rows.length === 0) return report;
  await storage.init([BUCKETS.covers]);

  const albums = rows.filter((row) => !row.external_id.startsWith('s'));
  const singles = rows.filter((row) => row.external_id.startsWith('s'));
  const byExternal = new Map(rows.map((row) => [row.external_id, row.id]));

  const save = async (externalId: string, image: string) => {
    const albumId = byExternal.get(externalId);
    if (albumId === undefined || !isHttpUrl(image)) return;
    report.checked += 1;
    try {
      const { key } = await downloadToStorage({
        fetchImpl,
        storage,
        url: image,
        bucket: BUCKETS.covers,
        keyFor: (type) => {
          const ext = COVER_EXTENSIONS[type];
          return ext ? `jamendo/thumb/${externalId}.${ext}` : null;
        },
        maxBytes: MAX_COVER_BYTES,
      });
      await sequelize.query(
        `UPDATE albums SET cover_thumb_key = :key, updated_at = now()
          WHERE id = :id AND cover_thumb_key IS NULL`,
        { replacements: { key, id: albumId } },
      );
      report.copied += 1;
    } catch (error) {
      report.failed += 1;
      log(`Jamendo: превью альбома ${externalId} не скопировано (${errorText(error)})`);
    }
  };

  for (const batch of chunks(albums, BATCH)) {
    try {
      const results = await client.getAlbums(
        batch.map((row) => row.external_id),
        THUMB_WIDTH,
      );
      for (const raw of results) {
        const record = parseJamendoImageRecord(raw);
        if (record) await save(record.id, record.image);
      }
    } catch (error) {
      report.failed += batch.length;
      log(`Jamendo: превью альбомов, пачка не получена (${errorText(error)})`);
    }
  }
  for (const batch of chunks(singles, BATCH)) {
    try {
      const results = await client.getTracks({
        ids: batch.map((row) => row.external_id.slice(1)),
        limit: batch.length,
        offset: 0,
        imageSize: THUMB_WIDTH,
        include: '',
      });
      for (const raw of results.results) {
        const record = parseJamendoImageRecord(raw);
        if (record) await save(`s${record.id}`, record.image);
      }
    } catch (error) {
      report.failed += batch.length;
      log(`Jamendo: превью синглов, пачка не получена (${errorText(error)})`);
    }
  }
  return report;
}

/** Догон при старте сервера: фото артистов, затем превью обложек. Ошибки не пробрасываются. */
export async function runCatalogBackfill(options: EnrichOptions): Promise<void> {
  const log = options.log ?? (() => undefined);
  try {
    const avatars = await syncArtistAvatars(options);
    const thumbs = await syncAlbumThumbs(options);
    if (avatars.checked + thumbs.checked + avatars.failed + thumbs.failed > 0) {
      log(
        `Jamendo: догон готов, фото артистов ${avatars.copied}/${avatars.checked}, ` +
          `превью обложек ${thumbs.copied}/${thumbs.checked}, ошибок ${avatars.failed + thumbs.failed}`,
      );
    }
  } catch (error) {
    log(`Jamendo: догон не выполнен (${errorText(error)})`);
  }
}
