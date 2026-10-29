import { readFile } from 'node:fs/promises';
import { QueryTypes, type Sequelize } from 'sequelize';
import { BUCKETS } from '../storage.js';
import type { Storage } from '../storage-types.js';
import { buildDemoCatalog, type DemoArtist } from './catalog-data.js';
import { loadExtraCatalog } from './extra.js';
import { renderCoverSvg } from './cover-svg.js';
import { encodeMp3 } from './mp3.js';
import { SAMPLE_RATE, synthTrack } from './synth.js';

export interface DemoSeedOptions {
  sequelize: Sequelize;
  storage: Storage;
  log?: (message: string) => void;
  /** перегенерировать аудио, даже если файл уже лежит в хранилище */
  regenerate?: boolean;
  /** подмножество каталога (тесты); по умолчанию весь демо-каталог */
  catalog?: DemoArtist[];
  /**
   * Явное разрешение запуска в production (публичная демо-витрина, SEED_ON_START=1 в infra/render).
   * Без него в production сид бросает ошибку. Пользователей и пароли сид не создаёт.
   */
  allowProduction?: boolean;
}

export interface DemoSeedReport {
  artists: number;
  albums: number;
  tracks: number;
  lyrics: number;
  audioGenerated: number;
  audioSkipped: number;
  coversWritten: number;
}

function assertNotProduction(allowProduction = false): void {
  if (process.env.NODE_ENV === 'production' && !allowProduction) {
    throw new Error('Демо-каталог нельзя создавать в production');
  }
}

/** Рендерит аудио трека в MP3 128 kbps (моно, 44.1 кГц). */
export function renderDemoMp3(spec: Parameters<typeof synthTrack>[0]): Buffer {
  return encodeMp3(synthTrack(spec), SAMPLE_RATE, 128);
}

/**
 * Создаёт демо-каталог: артисты, альбомы, треки (published, source='local', external_id='demo-…'),
 * аудио (MP3, синтез) и SVG-обложки кладутся в хранилище. Идемпотентно: записи обновляются по
 * (source, external_id), готовые аудиофайлы не пересоздаются, play_count существующих треков не сбрасывается.
 */
export async function seedDemoCatalog(options: DemoSeedOptions): Promise<DemoSeedReport> {
  assertNotProduction(options.allowProduction);
  const { sequelize, storage, regenerate = false } = options;
  const log = options.log ?? (() => undefined);
  let catalog = options.catalog;
  if (!catalog) {
    // личные треки владельца (apps/api/.demo-extra): нет манифеста или файлов - шаг пропускается
    const extra = await loadExtraCatalog();
    for (const note of extra.notes) log(note);
    catalog = [...buildDemoCatalog(), ...extra.catalog];
  }
  const report: DemoSeedReport = {
    artists: 0,
    albums: 0,
    tracks: 0,
    lyrics: 0,
    audioGenerated: 0,
    audioSkipped: 0,
    coversWritten: 0,
  };

  await storage.init([BUCKETS.audio, BUCKETS.covers]);

  // 1. файлы (долгая часть) - до транзакции в БД
  for (const artist of catalog) {
    for (const album of artist.albums) {
      if (album.cover) {
        await storage.put(
          BUCKETS.covers,
          album.coverKey,
          album.cover.bytes,
          album.cover.contentType,
        );
      } else {
        const svg = renderCoverSvg({ title: album.title, artist: artist.name, hue: album.hue });
        await storage.put(BUCKETS.covers, album.coverKey, svg, 'image/svg+xml');
      }
      report.coversWritten += 1;

      for (const track of album.tracks) {
        if (!regenerate && (await storage.exists(BUCKETS.audio, track.audioKey))) {
          report.audioSkipped += 1;
          continue;
        }
        const mp3 = track.audioFile ? await readFile(track.audioFile) : renderDemoMp3(track.spec);
        await storage.put(BUCKETS.audio, track.audioKey, mp3, 'audio/mpeg');
        report.audioGenerated += 1;
        log(
          `аудио: ${track.audioKey} (${track.title}, ${track.durationSec} с, ${mp3.length} байт)`,
        );
      }
    }
  }

  // 2. строки БД - одной транзакцией
  const genreRows = await sequelize.query<{ id: number; slug: string }>(
    'SELECT id, slug FROM genres',
    { type: QueryTypes.SELECT },
  );
  const genreIds = new Map(genreRows.map((g) => [g.slug, g.id]));
  const needed = new Set(catalog.flatMap((a) => a.genres));
  const missing = [...needed].filter((slug) => !genreIds.has(slug));
  if (missing.length > 0) {
    throw new Error(
      `В БД нет жанров: ${missing.join(', ')}. Сначала выполните сид жанров (npm run db:seed -w @volna/api).`,
    );
  }

  await sequelize.transaction(async (transaction) => {
    const artistIds = new Map<string, number>();
    for (const artist of catalog) {
      const [row] = await sequelize.query<{ id: number }>(
        `INSERT INTO artists (name, slug, bio, source, external_id, created_at, updated_at)
         VALUES (:name, :slug, :bio, 'local', :externalId, now(), now())
         ON CONFLICT (source, external_id) DO UPDATE
           SET name = EXCLUDED.name, slug = EXCLUDED.slug, bio = EXCLUDED.bio,
               deleted_at = NULL, updated_at = now()
         RETURNING id`,
        {
          replacements: {
            name: artist.name,
            slug: artist.slug,
            bio: artist.bio,
            externalId: artist.externalId,
          },
          type: QueryTypes.SELECT,
          transaction,
        },
      );
      artistIds.set(artist.slug, row!.id);
      report.artists += 1;
    }

    for (const artist of catalog) {
      const artistId = artistIds.get(artist.slug)!;
      for (const album of artist.albums) {
        const [albumRow] = await sequelize.query<{ id: number }>(
          `INSERT INTO albums (artist_id, title, cover_key, release_date, type, source, external_id, created_at, updated_at)
           VALUES (:artistId, :title, :coverKey, :releaseDate, :type, 'local', :externalId, now(), now())
           ON CONFLICT (source, external_id) DO UPDATE
             SET artist_id = EXCLUDED.artist_id, title = EXCLUDED.title, cover_key = EXCLUDED.cover_key,
                 release_date = EXCLUDED.release_date, type = EXCLUDED.type, updated_at = now()
           RETURNING id`,
          {
            replacements: {
              artistId,
              title: album.title,
              coverKey: album.coverKey,
              releaseDate: album.releaseDate,
              type: album.type,
              externalId: album.externalId,
            },
            type: QueryTypes.SELECT,
            transaction,
          },
        );
        const albumId = albumRow!.id;
        report.albums += 1;

        for (const track of album.tracks) {
          // play_count при повторном запуске не трогаем (живая статистика прослушиваний)
          const [trackRow] = await sequelize.query<{ id: number }>(
            `INSERT INTO tracks (album_id, title, duration_sec, track_number, audio_key, status, source, external_id,
                                 license, attribution, play_count, published_at, created_at, updated_at)
             VALUES (:albumId, :title, :durationSec, :trackNumber, :audioKey, 'published', 'local', :externalId,
                     :license, :attribution, :playCount, :publishedAt, now(), now())
             ON CONFLICT (source, external_id) DO UPDATE
               SET album_id = EXCLUDED.album_id, title = EXCLUDED.title, duration_sec = EXCLUDED.duration_sec,
                   track_number = EXCLUDED.track_number, audio_key = EXCLUDED.audio_key, status = 'published',
                   license = EXCLUDED.license, attribution = EXCLUDED.attribution,
                   published_at = EXCLUDED.published_at, updated_at = now()
             RETURNING id`,
            {
              replacements: {
                albumId,
                title: track.title,
                durationSec: track.durationSec,
                trackNumber: track.trackNumber,
                audioKey: track.audioKey,
                externalId: track.externalId,
                license: track.license,
                attribution: track.attribution,
                playCount: track.playCount,
                publishedAt: track.publishedAt,
              },
              type: QueryTypes.SELECT,
              transaction,
            },
          );
          const trackId = trackRow!.id;
          report.tracks += 1;

          await sequelize.query(
            `INSERT INTO track_artists (track_id, artist_id, role, created_at)
             VALUES (:trackId, :artistId, 'main', now()) ON CONFLICT DO NOTHING`,
            { replacements: { trackId, artistId }, transaction },
          );
          if (track.lyrics) {
            // тексты с другим source (manual, jamendo) демо-сид не перезаписывает
            await sequelize.query(
              `INSERT INTO track_lyrics (track_id, format, raw, source, language, created_at, updated_at)
               VALUES (:trackId, 'lrc', :raw, 'demo', :language, now(), now())
               ON CONFLICT (track_id) DO UPDATE
                 SET raw = EXCLUDED.raw, language = EXCLUDED.language, updated_at = now()
               WHERE track_lyrics.source = 'demo'`,
              {
                replacements: { trackId, raw: track.lyrics.raw, language: track.lyrics.language },
                transaction,
              },
            );
            report.lyrics += 1;
          }
          for (const featSlug of track.featArtistSlugs) {
            const featId = artistIds.get(featSlug);
            if (featId === undefined) throw new Error(`Нет гостевого артиста ${featSlug}`);
            await sequelize.query(
              `INSERT INTO track_artists (track_id, artist_id, role, created_at)
               VALUES (:trackId, :featId, 'feat', now()) ON CONFLICT DO NOTHING`,
              { replacements: { trackId, featId }, transaction },
            );
          }
          for (const slug of track.genres) {
            await sequelize.query(
              `INSERT INTO track_genres (track_id, genre_id, created_at)
               VALUES (:trackId, :genreId, now()) ON CONFLICT DO NOTHING`,
              { replacements: { trackId, genreId: genreIds.get(slug) }, transaction },
            );
          }
        }
      }
    }
  });

  return report;
}

/**
 * Снимает встроенный демо-каталог с публикации (DEMO_CATALOG=off): демо-артисты (external_id demo-rNN)
 * удаляются мягко, а трек без живого главного артиста невидим везде (правила видимости каталога).
 * Идемпотентно; Jamendo-треки и личные треки .demo-extra (demo-x-*) не затрагиваются, файлы остаются.
 */
export async function unpublishDemoCatalog(sequelize: Sequelize): Promise<{ artists: number }> {
  const [, meta] = await sequelize.query(
    `UPDATE artists SET deleted_at = now(), updated_at = now()
      WHERE source = 'local' AND external_id ~ '^demo-r[0-9]+$' AND deleted_at IS NULL`,
  );
  return { artists: (meta as { rowCount?: number } | undefined)?.rowCount ?? 0 };
}

/** Удаляет демо-данные (БД и файлы). Остальной каталог не затрагивается. */
export async function removeDemoCatalog(options: {
  sequelize: Sequelize;
  storage: Storage;
  catalog?: DemoArtist[];
}): Promise<{ tracks: number }> {
  assertNotProduction();
  const { sequelize, storage } = options;
  const catalog = options.catalog ?? [...buildDemoCatalog(), ...(await loadExtraCatalog()).catalog];

  const removed = await sequelize.transaction(async (transaction) => {
    const [, tracksMeta] = await sequelize.query(
      `DELETE FROM tracks WHERE source = 'local' AND external_id LIKE 'demo-%'`,
      { transaction },
    );
    await sequelize.query(
      `DELETE FROM albums WHERE source = 'local' AND external_id LIKE 'demo-%'`,
      { transaction },
    );
    await sequelize.query(
      `DELETE FROM artists WHERE source = 'local' AND external_id LIKE 'demo-%'`,
      { transaction },
    );
    return (tracksMeta as { rowCount?: number } | undefined)?.rowCount ?? 0;
  });

  for (const artist of catalog) {
    for (const album of artist.albums) {
      await storage.delete(BUCKETS.covers, album.coverKey);
      for (const track of album.tracks) await storage.delete(BUCKETS.audio, track.audioKey);
    }
  }
  return { tracks: removed };
}
