import { QueryTypes, type Sequelize } from 'sequelize';
import {
  audiusStreamUrl,
  audiusTrackUrl,
  isImportable,
  mapAudiusGenre,
  parseAudiusTrack,
  type AudiusTrack,
} from './audius.js';
import { MAIN_GENRES, ensureGenre, mapGenreTag, slugify } from './jamendo-import.js';

/**
 * Импорт треков Audius в каталог. Идемпотентен по (source='audius', external_id) у артистов,
 * альбомов (каждый трек - сингл с external_id = id трека) и треков. Файлы не копируются:
 * аудио - ссылка на стрим Audius, обложки и фото - внешние URL.
 */

export interface ImportedAudiusTrack {
  externalId: string;
  trackId: number;
  inserted: boolean;
}

/** Slug жанра каталога для трека Audius или 'skip' (не музыка). */
export function genreFor(track: AudiusTrack): string {
  const mapped = mapAudiusGenre(track.genre);
  if (mapped === 'skip') return 'skip';
  const slug = mapped ?? mapGenreTag(track.genre) ?? 'pop';
  return MAIN_GENRES.has(slug) ? slug : 'pop';
}

export async function importAudiusRecords(
  raws: unknown[],
  options: { sequelize: Sequelize; log?: (message: string) => void },
): Promise<ImportedAudiusTrack[]> {
  const log = options.log ?? (() => undefined);
  const saved: ImportedAudiusTrack[] = [];
  const seen = new Set<string>();
  for (const raw of raws) {
    const track = parseAudiusTrack(raw);
    if (!track || seen.has(track.id) || !isImportable(track)) continue;
    seen.add(track.id);
    const genre = genreFor(track);
    if (genre === 'skip') continue;
    try {
      saved.push(await saveTrack(options.sequelize, track, genre));
    } catch (error) {
      log(`Audius трек ${track.id}: не сохранён (${error instanceof Error ? error.message : 'ошибка'})`);
    }
  }
  return saved;
}

async function saveTrack(
  sequelize: Sequelize,
  track: AudiusTrack,
  genre: string,
): Promise<ImportedAudiusTrack> {
  return sequelize.transaction(async (transaction) => {
    const q = <T extends object>(sql: string, replacements: Record<string, unknown>) =>
      sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });

    const [existing] = await q<{ id: number }>(
      `SELECT id FROM artists WHERE source = 'audius' AND external_id = :id`,
      { id: track.artistId },
    );
    let artistId: number;
    if (existing) {
      artistId = existing.id;
      await sequelize.query(
        `UPDATE artists SET name = :name, avatar_url = COALESCE(avatar_url, :avatar), updated_at = now()
          WHERE id = :id`,
        {
          replacements: { id: artistId, name: track.artistName.slice(0, 255), avatar: track.avatar480 },
          transaction,
        },
      );
    } else {
      let slug = slugify(track.artistHandle || track.artistName) || `audius-${track.artistId}`;
      const taken = await q(`SELECT 1 FROM artists WHERE slug = :slug`, { slug });
      if (taken.length > 0) slug = `${slug}-a${track.artistId}`.slice(0, 255);
      const [row] = await q<{ id: number }>(
        `INSERT INTO artists (name, slug, avatar_url, source, external_id, created_at, updated_at)
         VALUES (:name, :slug, :avatar, 'audius', :id, now(), now()) RETURNING id`,
        { name: track.artistName.slice(0, 255), slug, avatar: track.avatar480, id: track.artistId },
      );
      artistId = row!.id;
    }

    const [album] = await q<{ id: number }>(
      `INSERT INTO albums (artist_id, title, cover_url_external, cover_thumb_url_external,
                           release_date, type, source, external_id, created_at, updated_at)
       VALUES (:artistId, :title, :cover, :thumb, :releaseDate, 'single', 'audius', :id, now(), now())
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
        cover: track.artwork480,
        thumb: track.artwork150,
        releaseDate: track.releaseDate && !Number.isNaN(Date.parse(track.releaseDate))
          ? track.releaseDate
          : null,
        id: track.id,
      },
    );

    const [row] = await q<{ id: number; inserted: boolean }>(
      `INSERT INTO tracks (album_id, title, duration_sec, audio_url, source_url, status, source, external_id,
                           attribution, play_count, published_at, created_at, updated_at)
       VALUES (:albumId, :title, :duration, :audioUrl, :sourceUrl, 'published', 'audius', :id,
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
        audioUrl: audiusStreamUrl(track.id),
        sourceUrl: audiusTrackUrl(track),
        id: track.id,
        attribution: `${track.artistName} — ${track.title}, Audius. Источник: ${audiusTrackUrl(track) ?? 'https://audius.co'}`,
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
