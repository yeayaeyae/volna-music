import {
  Album,
  Artist,
  Genre,
  Track,
  TrackArtist,
  TrackGenre,
  sequelize,
} from '../../src/models/index.js';
import type { AlbumType } from '../../src/models/album.js';
import type { TrackArtistRole } from '../../src/models/track-artist.js';
import type { TrackStatus } from '../../src/models/track.js';

/** Фабрики каталога: данные создаются напрямую в БД (без сидов и HTTP). */

let counter = 0;
const next = () => ++counter;

export async function makeArtist(
  o: { name?: string; slug?: string; bio?: string | null; avatarUrl?: string | null } = {},
): Promise<Artist> {
  const n = next();
  return Artist.create({
    userId: null,
    name: o.name ?? `Артист ${n}`,
    slug: o.slug ?? `artist-${n}`,
    bio: o.bio ?? null,
    avatarUrl: o.avatarUrl ?? null,
    externalId: null,
  });
}

export async function makeGenre(name: string, slug: string): Promise<Genre> {
  return Genre.create({ name, slug });
}

export async function makeAlbum(
  artist: Artist,
  o: {
    title?: string;
    coverKey?: string | null;
    releaseDate?: string | null;
    type?: AlbumType;
    createdAt?: Date;
  } = {},
): Promise<Album> {
  const n = next();
  return Album.create({
    artistId: artist.id,
    title: o.title ?? `Альбом ${n}`,
    coverKey: o.coverKey ?? null,
    releaseDate: o.releaseDate ?? null,
    type: o.type ?? 'album',
    externalId: null,
    ...(o.createdAt && { createdAt: o.createdAt }),
  });
}

export interface TrackOptions {
  title?: string;
  status?: TrackStatus;
  /** главный артист (role main); или список с ролями в `artists` */
  artist?: Artist;
  artists?: { artist: Artist; role?: TrackArtistRole }[];
  album?: Album | null;
  trackNumber?: number | null;
  genres?: Genre[];
  playCount?: number;
  publishedAt?: Date | null;
  durationSec?: number | null;
  license?: string | null;
  attribution?: string | null;
  source?: 'local' | 'jamendo';
}

/** По умолчанию - опубликованный трек с новым артистом. */
export async function makeTrack(o: TrackOptions = {}): Promise<Track> {
  const n = next();
  const status = o.status ?? 'published';
  const track = await Track.create({
    albumId: o.album?.id ?? null,
    title: o.title ?? `Трек ${n}`,
    durationSec: o.durationSec === undefined ? 180 : o.durationSec,
    trackNumber: o.trackNumber ?? null,
    audioKey: status === 'published' || status === 'pending_moderation' ? `audio/${n}.mp3` : null,
    originalKey: null,
    status,
    rejectReason: null,
    source: o.source ?? 'local',
    externalId: null,
    license: o.license ?? null,
    attribution: o.attribution ?? null,
    playCount: o.playCount ?? 0,
    publishedAt: o.publishedAt === undefined ? new Date() : o.publishedAt,
  });
  const artists = o.artists ?? [
    { artist: o.artist ?? (await makeArtist()), role: 'main' as const },
  ];
  for (const { artist, role } of artists) {
    await TrackArtist.create({ trackId: track.id, artistId: artist.id, role: role ?? 'main' });
  }
  for (const genre of o.genres ?? []) {
    await TrackGenre.create({ trackId: track.id, genreId: genre.id });
  }
  return track;
}

/**
 * Быстро создаёт `count` опубликованных треков одного артиста (bulk), для проверки пагинации.
 * `statuses` - статусы по кругу (по умолчанию все published).
 */
export async function makeManyTracks(
  count: number,
  artist: Artist,
  statuses: TrackStatus[] = ['published'],
): Promise<Track[]> {
  const base = next() * 1000;
  const tracks = await Track.bulkCreate(
    Array.from({ length: count }, (_, i) => {
      const status = statuses[i % statuses.length]!;
      return {
        albumId: null,
        title: `Массовый ${base + i}`,
        durationSec: 120,
        trackNumber: null,
        audioKey: status === 'published' ? `audio/bulk-${base + i}.mp3` : null,
        originalKey: null,
        status,
        rejectReason: null,
        source: 'local' as const,
        externalId: null,
        license: null,
        attribution: null,
        playCount: 0,
        publishedAt: new Date(Date.now() - i * 1000),
      };
    }),
    { returning: true },
  );
  await TrackArtist.bulkCreate(
    tracks.map((t) => ({ trackId: t.id, artistId: artist.id, role: 'main' as const })),
  );
  return tracks;
}

/** `options` есть у экземпляра Sequelize в рантайме, но не описан в публичных типах. */
interface SequelizeWithOptions {
  options: { logging?: unknown };
}

/** Считает SQL-запросы, выполненные за время `fn`, через logging-хук Sequelize. */
export async function countQueries<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; queries: string[] }> {
  const queries: string[] = [];
  const { options } = sequelize as unknown as SequelizeWithOptions;
  const previous = options.logging;
  options.logging = (sql: string) => {
    queries.push(sql);
  };
  try {
    const result = await fn();
    return { result, queries };
  } finally {
    options.logging = previous;
  }
}
