import { QueryTypes, type Sequelize } from 'sequelize';
import { deezerTrackApiUrl, isDeezerImportable, parseDeezerTrack, type DeezerTrack } from './deezer.js';
import { MAIN_GENRES, ensureGenre, slugify } from './jamendo-import.js';

/**
 * Импорт треков Deezer (превью 30 с) в каталог. Идемпотентен по (source='deezer', external_id) у
 * артистов, альбомов (каждый трек - сингл с external_id = id трека) и треков. Превью-URL не
 * хранится (подписан и протухает): audio_url - служебная ссылка на трек в API, свежее превью
 * берётся при стриме. Обложки и фото - внешние URL.
 */

export interface ImportedDeezerTrack {
  externalId: string;
  trackId: number;
  inserted: boolean;
}

export async function importDeezerRecords(
  raws: unknown[],
  options: { sequelize: Sequelize; genre?: string; log?: (message: string) => void },
): Promise<ImportedDeezerTrack[]> {
  const log = options.log ?? (() => undefined);
  const genre = options.genre && MAIN_GENRES.has(options.genre) ? options.genre : 'pop';
  const saved: ImportedDeezerTrack[] = [];
  const seen = new Set<string>();
  for (const raw of raws) {
    const track = parseDeezerTrack(raw);
    if (!track || seen.has(track.id) || !isDeezerImportable(track)) continue;
    seen.add(track.id);
    try {
      saved.push(await saveTrack(options.sequelize, track, genre));
    } catch (error) {
      log(`Deezer трек ${track.id}: не сохранён (${error instanceof Error ? error.message : 'ошибка'})`);
    }
  }
  return saved;
}

async function saveTrack(
  sequelize: Sequelize,
  track: DeezerTrack,
  genre: string,
): Promise<ImportedDeezerTrack> {
  return sequelize.transaction(async (transaction) => {
    const q = <T extends object>(sql: string, replacements: Record<string, unknown>) =>
      sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });

    const [existing] = await q<{ id: number }>(
      `SELECT id FROM artists WHERE source = 'deezer' AND external_id = :id`,
      { id: track.artistId },
    );
    let artistId: number;
    if (existing) {
      artistId = existing.id;
      await sequelize.query(
        `UPDATE artists SET name = :name, avatar_url = COALESCE(avatar_url, :avatar), updated_at = now()
          WHERE id = :id`,
        {
          replacements: { id: artistId, name: track.artistName.slice(0, 255), avatar: track.avatar },
          transaction,
        },
      );
    } else {
      let slug = slugify(track.artistName) || `deezer-${track.artistId}`;
      const taken = await q(`SELECT 1 FROM artists WHERE slug = :slug`, { slug });
      if (taken.length > 0) slug = `${slug}-d${track.artistId}`.slice(0, 255);
      const [row] = await q<{ id: number }>(
        `INSERT INTO artists (name, slug, avatar_url, source, external_id, created_at, updated_at)
         VALUES (:name, :slug, :avatar, 'deezer', :id, now(), now()) RETURNING id`,
        { name: track.artistName.slice(0, 255), slug, avatar: track.avatar, id: track.artistId },
      );
      artistId = row!.id;
    }

    const [album] = await q<{ id: number }>(
      `INSERT INTO albums (artist_id, title, cover_url_external, cover_thumb_url_external,
                           release_date, type, source, external_id, created_at, updated_at)
       VALUES (:artistId, :title, :cover, :thumb, :releaseDate, 'single', 'deezer', :id, now(), now())
       ON CONFLICT (source, external_id) DO UPDATE
         SET artist_id = EXCLUDED.artist_id, title = EXCLUDED.title,
             cover_url_external = COALESCE(EXCLUDED.cover_url_external, albums.cover_url_external),
             cover_thumb_url_external =
               COALESCE(EXCLUDED.cover_thumb_url_external, albums.cover_thumb_url_external),
             updated_at = now()
       RETURNING id`,
      {
        artistId,
        title: track.title.slice(0, 255),
        cover: track.cover,
        thumb: track.coverThumb,
        releaseDate:
          track.releaseDate && !Number.isNaN(Date.parse(track.releaseDate)) ? track.releaseDate : null,
        id: track.id,
      },
    );

    const [row] = await q<{ id: number; inserted: boolean }>(
      `INSERT INTO tracks (album_id, title, duration_sec, audio_url, source_url, status, source, external_id,
                           attribution, play_count, published_at, created_at, updated_at)
       VALUES (:albumId, :title, :duration, :audioUrl, :sourceUrl, 'published', 'deezer', :id,
               :attribution, 0, now(), now(), now())
       ON CONFLICT (source, external_id) DO UPDATE
         SET album_id = EXCLUDED.album_id, title = EXCLUDED.title, duration_sec = EXCLUDED.duration_sec,
             audio_url = EXCLUDED.audio_url, source_url = EXCLUDED.source_url,
             attribution = EXCLUDED.attribution, updated_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      {
        albumId: album!.id,
        title: track.title.slice(0, 255),
        duration: track.durationSec,
        audioUrl: deezerTrackApiUrl(track.id),
        sourceUrl: track.link,
        id: track.id,
        attribution: `${track.artistName} — ${track.title}, Deezer (превью 30 с)`.slice(0, 1000),
      },
    );
    const trackId = row!.id;

    await sequelize.query(
      `INSERT INTO track_artists (track_id, artist_id, role, created_at)
       VALUES (:trackId, :artistId, 'main', now()) ON CONFLICT DO NOTHING`,
      { replacements: { trackId, artistId }, transaction },
    );
    const genreId = await ensureGenre({ sequelize }, transaction, genre);
    await sequelize.query(
      `INSERT INTO track_genres (track_id, genre_id, created_at)
       VALUES (:trackId, :genreId, now()) ON CONFLICT DO NOTHING`,
      { replacements: { trackId, genreId }, transaction },
    );
    return { externalId: track.id, trackId, inserted: row!.inserted };
  });
}
