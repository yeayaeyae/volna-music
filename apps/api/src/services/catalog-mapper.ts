import { GENRE_MIN_TRACKS, genreNameRu } from '@volna/shared';
import type {
  AlbumDto,
  AlbumTypeDto,
  ArtistDto,
  ContentSourceDto,
  GenreDto,
  TrackArtistRoleDto,
  TrackDto,
  TrackListenLinks,
} from '@volna/shared';
import { coverThumbUrl, coverUrl, streamUrl } from '../lib/urls.js';
import { albumVisible, artistVisible, select, trackVisible } from './catalog-sql.js';

/**
 * Сборка DTO по списку id пачкой: фиксированное число запросов независимо от размера списка
 * (треки + альбом, артисты, жанры; альбомы; артисты). Порядок результата = порядок `ids`,
 * id, которых уже нет или которые стали невидимыми, пропускаются.
 */

/** Поисковые ссылки на полное прослушивание «артист трек». */
export function listenLinksFor(artist: string, title: string): TrackListenLinks {
  const q = encodeURIComponent(`${artist} ${title}`.trim());
  return {
    yandex: `https://music.yandex.ru/search?text=${q}`,
    vk: `https://vk.com/audio?q=${q}`,
    spotify: `https://open.spotify.com/search/${q}`,
  };
}

/** Код «CC BY-NC-SA 3.0» / «CC0 1.0» -> страница лицензии; иное (демо) -> undefined. */
export function licenseUrlFor(code: string | null): string | undefined {
  if (!code) return undefined;
  const zero = /^CC0 (\d\.\d)$/.exec(code);
  if (zero) return `https://creativecommons.org/publicdomain/zero/${zero[1]}/`;
  const m = /^CC (BY(?:-NC)?(?:-ND|-SA)?) (\d\.\d)$/.exec(code);
  return m ? `https://creativecommons.org/licenses/${m[1]!.toLowerCase()}/${m[2]}/` : undefined;
}

interface TrackRow {
  id: number;
  title: string;
  duration_sec: number | null;
  track_number: number | null;
  license: string | null;
  attribution: string | null;
  source: ContentSourceDto;
  source_url: string | null;
  play_count: number;
  album_id: number | null;
  album_title: string | null;
  album_cover_key: string | null;
  album_cover_thumb_key: string | null;
  album_cover_url_external: string | null;
  album_cover_thumb_url_external: string | null;
  /** альбом виден по правилам каталога (иначе `GET /albums/:id` отвечает 404) */
  album_visible: boolean;
}

interface TrackArtistRow {
  track_id: number;
  id: number;
  name: string;
  slug: string;
  role: TrackArtistRoleDto;
}

interface TrackGenreRow {
  track_id: number;
  slug: string;
  name: string;
}

function groupBy<T>(rows: T[], key: (row: T) => number): Map<number, T[]> {
  const map = new Map<number, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}

function inOrder<T extends { id: number }>(ids: number[], items: T[]): T[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const result: T[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    if (item) result.push(item);
  }
  return result;
}

export async function loadTracks(ids: number[]): Promise<TrackDto[]> {
  if (ids.length === 0) return [];

  const [tracks, artists, genres] = await Promise.all([
    select<TrackRow>(
      `SELECT t.id, t.title, t.duration_sec, t.track_number, t.license, t.attribution, t.source, t.source_url,
              t.play_count, al.id AS album_id, al.title AS album_title, al.cover_key AS album_cover_key,
              al.cover_thumb_key AS album_cover_thumb_key,
              al.cover_url_external AS album_cover_url_external,
              al.cover_thumb_url_external AS album_cover_thumb_url_external,
              (al.id IS NOT NULL AND aar.id IS NOT NULL AND ${albumVisible('al', 'aar')}) AS album_visible
         FROM tracks t
         LEFT JOIN albums al ON al.id = t.album_id
         LEFT JOIN artists aar ON aar.id = al.artist_id
        WHERE t.id IN (:ids)`,
      { ids },
    ),
    select<TrackArtistRow>(
      `SELECT ta.track_id, a.id, a.name, a.slug, ta.role
         FROM track_artists ta
         JOIN artists a ON a.id = ta.artist_id AND a.deleted_at IS NULL
        WHERE ta.track_id IN (:ids)
        ORDER BY ta.track_id, (ta.role = 'main') DESC, ta.created_at, a.id`,
      { ids },
    ),
    select<TrackGenreRow>(
      `SELECT tg.track_id, g.slug, g.name
         FROM track_genres tg
         JOIN genres g ON g.id = tg.genre_id
        WHERE tg.track_id IN (:ids)
        ORDER BY tg.track_id, lower(g.name), g.id`,
      { ids },
    ),
  ]);

  const artistsByTrack = groupBy(artists, (row) => row.track_id);
  const genresByTrack = groupBy(genres, (row) => row.track_id);

  const dtos = tracks.map((row): TrackDto => {
    const showAlbum = row.album_visible && row.album_id !== null;
    const cover = showAlbum
      ? (coverUrl(row.album_cover_key) ?? row.album_cover_url_external)
      : null;
    const thumb = showAlbum
      ? (coverThumbUrl(row.album_cover_thumb_key, row.album_cover_key) ??
        row.album_cover_thumb_url_external ??
        row.album_cover_url_external)
      : null;
    return {
      id: row.id,
      title: row.title,
      durationSec: row.duration_sec,
      ...(row.track_number !== null && { trackNumber: row.track_number }),
      artists: (artistsByTrack.get(row.id) ?? []).map((a) => ({
        id: a.id,
        name: a.name,
        slug: a.slug,
        role: a.role,
      })),
      ...(showAlbum && {
        album: {
          id: row.album_id!,
          title: row.album_title ?? '',
          coverUrl: cover,
          coverThumbUrl: thumb,
        },
      }),
      genres: (genresByTrack.get(row.id) ?? []).map((g) => ({
        slug: g.slug,
        name: genreNameRu(g.slug, g.name),
      })),
      coverUrl: cover,
      coverThumbUrl: thumb,
      ...(row.license !== null && { license: row.license }),
      ...(licenseUrlFor(row.license) && { licenseUrl: licenseUrlFor(row.license) }),
      ...(row.attribution !== null && { attribution: row.attribution }),
      source: row.source,
      ...(row.source_url !== null && { sourceUrl: row.source_url }),
      ...(row.source === 'deezer' && {
        isPreview: true,
        previewSeconds: 30,
        listenLinks: listenLinksFor(
          (artistsByTrack.get(row.id) ?? []).find((a) => a.role === 'main')?.name ?? '',
          row.title,
        ),
      }),
      playCount: row.play_count,
      streamUrl: streamUrl(row.id),
    };
  });
  return inOrder(ids, dtos);
}

interface AlbumRow {
  id: number;
  title: string;
  cover_key: string | null;
  cover_url_external: string | null;
  cover_thumb_url_external: string | null;
  cover_thumb_key: string | null;
  release_date: string | null;
  type: AlbumTypeDto;
  track_count: number;
  license: string | null;
  artist_id: number;
  artist_name: string;
  artist_slug: string;
}

export async function loadAlbums(ids: number[]): Promise<AlbumDto[]> {
  if (ids.length === 0) return [];
  const rows = await select<AlbumRow>(
    `SELECT al.id, al.title, al.cover_key, al.cover_thumb_key, al.cover_url_external,
            al.cover_thumb_url_external, to_char(al.release_date, 'YYYY-MM-DD') AS release_date,
            al.type, ar.id AS artist_id, ar.name AS artist_name, ar.slug AS artist_slug,
            (SELECT count(*)::int FROM tracks t WHERE t.album_id = al.id AND ${trackVisible('t')})
              AS track_count,
            (SELECT CASE WHEN count(DISTINCT t.license) = 1 AND count(t.license) = count(*)
                         THEN min(t.license) END
               FROM tracks t WHERE t.album_id = al.id AND ${trackVisible('t')}) AS license
       FROM albums al
       JOIN artists ar ON ar.id = al.artist_id
      WHERE al.id IN (:ids) AND ${albumVisible('al', 'ar')}`,
    { ids },
  );
  const dtos = rows.map((row): AlbumDto => ({
    id: row.id,
    title: row.title,
    coverUrl: coverUrl(row.cover_key) ?? row.cover_url_external,
    coverThumbUrl:
      coverThumbUrl(row.cover_thumb_key, row.cover_key) ??
      row.cover_thumb_url_external ??
      row.cover_url_external,
    releaseDate: row.release_date,
    type: row.type,
    trackCount: row.track_count,
    artist: { id: row.artist_id, name: row.artist_name, slug: row.artist_slug },
    ...(row.license && { license: row.license }),
    ...(licenseUrlFor(row.license) && { licenseUrl: licenseUrlFor(row.license) }),
  }));
  return inOrder(ids, dtos);
}

interface ArtistRow {
  id: number;
  name: string;
  slug: string;
  bio: string | null;
  avatar_url: string | null;
  /** обложка последнего видимого альбома: запасной вариант, если нет фото артиста */
  fallback_cover_key: string | null;
  fallback_cover_url_external: string | null;
  track_count: number;
}

/**
 * @param requireTracks true - как в списках (нужен хотя бы один видимый трек);
 *                      false - страница артиста (достаточно, что он не удалён).
 */
export async function loadArtists(ids: number[], requireTracks = true): Promise<ArtistDto[]> {
  if (ids.length === 0) return [];
  const rows = await select<ArtistRow>(
    `SELECT ar.id, ar.name, ar.slug, ar.bio, ar.avatar_url,
            (SELECT fal.cover_key FROM albums fal
              WHERE fal.artist_id = ar.id AND fal.cover_key IS NOT NULL
                AND ${albumVisible('fal', 'ar')}
              ORDER BY fal.release_date DESC NULLS LAST, fal.id DESC LIMIT 1) AS fallback_cover_key,
            (SELECT fal.cover_url_external FROM albums fal
              WHERE fal.artist_id = ar.id AND fal.cover_url_external IS NOT NULL
                AND ${albumVisible('fal', 'ar')}
              ORDER BY fal.release_date DESC NULLS LAST, fal.id DESC LIMIT 1) AS fallback_cover_url_external,
            (SELECT count(*)::int
               FROM track_artists ta JOIN tracks t ON t.id = ta.track_id
              WHERE ta.artist_id = ar.id AND ${trackVisible('t')}) AS track_count
       FROM artists ar
      WHERE ar.id IN (:ids) AND ${requireTracks ? artistVisible('ar') : 'ar.deleted_at IS NULL'}`,
    { ids },
  );
  const dtos = rows.map((row): ArtistDto => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    bio: row.bio,
    avatarUrl:
      row.avatar_url ??
      coverUrl(row.fallback_cover_key) ??
      row.fallback_cover_url_external,
    trackCount: row.track_count,
  }));
  return inOrder(ids, dtos);
}

interface GenreRow {
  id: number;
  slug: string;
  name: string;
  track_count: number;
}

export type GenreOrder = 'name' | 'popular';

/**
 * Жанры с видимыми треками и их количеством. По умолчанию жанры с числом треков меньше
 * GENRE_MIN_TRACKS скрыты (`minTracks: 1` показывает все). Названия - русские (справочник shared).
 */
export async function loadGenres(
  order: GenreOrder,
  limit?: number,
  minTracks: number = GENRE_MIN_TRACKS,
): Promise<GenreDto[]> {
  const orderBy =
    order === 'popular'
      ? 'track_count DESC, lower(g.name) ASC, g.id ASC'
      : 'lower(g.name) ASC, g.id ASC';
  const rows = await select<GenreRow>(
    `SELECT g.id, g.slug, g.name, count(t.id)::int AS track_count
       FROM genres g
       JOIN track_genres tg ON tg.genre_id = g.id
       JOIN tracks t ON t.id = tg.track_id AND ${trackVisible('t')}
      GROUP BY g.id
     HAVING count(t.id) >= :minTracks
      ORDER BY ${orderBy}
      ${limit ? 'LIMIT :limit' : ''}`,
    { limit, minTracks },
  );
  const genres = rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: genreNameRu(row.slug, row.name),
    trackCount: row.track_count,
  }));
  // порядок по русскому названию (в БД оно могло остаться английским)
  if (order === 'name') {
    genres.sort(
      (a, b) =>
        a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'ru') || a.id - b.id,
    );
  }
  return genres;
}
