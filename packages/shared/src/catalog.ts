import { z } from 'zod';

// DTO и схемы query-параметров каталога и поиска (контракт: docs/API.md, раздел Catalog и Search).

export const CATALOG_MAX_LIMIT = 50;
export const CATALOG_DEFAULT_LIMIT = 20;
export const CATALOG_MAX_PAGE = 100_000;
export const SEARCH_DEFAULT_LIMIT = 10;
export const SEARCH_MAX_QUERY_LENGTH = 100;
/** Размер блоков витрины и топа артиста. */
export const HOME_BLOCK_SIZE = 12;
export const ARTIST_TOP_TRACKS = 10;

export type ContentSourceDto = 'local' | 'jamendo' | 'audius' | 'deezer';
export type TrackArtistRoleDto = 'main' | 'feat';
export type AlbumTypeDto = 'album' | 'single' | 'ep';

// ---------- DTO ----------

export interface TrackArtistDto {
  id: number;
  name: string;
  slug: string;
  role: TrackArtistRoleDto;
}

export interface TrackAlbumDto {
  id: number;
  title: string;
  coverUrl: string | null;
  /** превью ~200 px; нет превью - равно coverUrl (в ответах API присутствует всегда) */
  coverThumbUrl?: string | null;
}

export interface TrackGenreDto {
  slug: string;
  name: string;
}

export interface TrackListenLinks {
  yandex: string;
  vk: string;
  spotify: string;
}

export interface TrackDto {
  id: number;
  title: string;
  durationSec: number | null;
  /** отсутствует, если номера нет */
  trackNumber?: number;
  artists: TrackArtistDto[];
  /** отсутствует у трека вне альбома */
  album?: TrackAlbumDto;
  genres: TrackGenreDto[];
  /** обложка альбома: `/media/covers/<cover_key>` или null */
  coverUrl: string | null;
  /** превью обложки для миниатюр; нет превью - равно coverUrl */
  coverThumbUrl?: string | null;
  /** короткий код лицензии: «CC BY-SA 3.0» */
  license?: string;
  /** страница лицензии (creativecommons.org); только для CC-кодов */
  licenseUrl?: string;
  /** автор и источник: строка для показа в интерфейсе */
  attribution?: string;
  source: ContentSourceDto;
  /** ссылка на трек на внешней площадке (у `audius` - https://audius.co/...); интерфейс показывает «Powered by Audius» */
  sourceUrl?: string;
  /** только `deezer`: доступно лишь превью */
  isPreview?: boolean;
  /** только `deezer`: длина превью, секунды (30) */
  previewSeconds?: number;
  /** только `deezer`: поисковые ссылки для полного прослушивания */
  listenLinks?: TrackListenLinks;
  playCount: number;
  /** `/api/tracks/:id/stream` */
  streamUrl: string;
}

export interface AlbumArtistDto {
  id: number;
  name: string;
  slug: string;
}

export interface AlbumDto {
  id: number;
  title: string;
  coverUrl: string | null;
  /** превью обложки для миниатюр; нет превью - равно coverUrl */
  coverThumbUrl?: string | null;
  /** YYYY-MM-DD */
  releaseDate: string | null;
  type: AlbumTypeDto;
  /** число видимых (опубликованных) треков */
  trackCount: number;
  artist: AlbumArtistDto;
  /** лицензия, если она одна на все видимые треки альбома */
  license?: string;
  licenseUrl?: string;
}

export interface AlbumDetailDto extends AlbumDto {
  tracks: TrackDto[];
}

export interface ArtistDto {
  id: number;
  name: string;
  slug: string;
  bio: string | null;
  avatarUrl: string | null;
  trackCount: number;
}

export interface ArtistDetailDto extends ArtistDto {
  followersCount: number;
  topTracks: TrackDto[];
  albums: AlbumDto[];
}

export interface GenreDto {
  id: number;
  slug: string;
  name: string;
  trackCount: number;
}

export interface SearchResultDto {
  tracks?: TrackDto[];
  albums?: AlbumDto[];
  artists?: ArtistDto[];
}

export interface SearchMeta {
  q: string;
  limit: number;
  /** живая догрузка из Jamendo; есть только когда она включена */
  jamendo?: { queried: boolean; imported: number; capped?: boolean };
  /** живая догрузка из Audius; есть только когда она включена */
  audius?: { queried: boolean; imported: number };
  /** живая догрузка из Deezer (превью 30 с); есть только когда она включена */
  deezer?: { queried: boolean; imported: number };
}

export interface HomeDto {
  newTracks: TrackDto[];
  newAlbums: AlbumDto[];
  popularTracks: TrackDto[];
  genres: GenreDto[];
  popularArtists: ArtistDto[];
}

export interface TotalMeta {
  total: number;
}

// ---------- схемы query / params ----------

const noNul = (value: string) => !value.includes('\u0000');
const NUL_MESSAGE = 'Значение содержит недопустимые символы';

/** Непустая строка (trim) без NUL: PostgreSQL не принимает \0 в тексте. */
const slugParam = (field: string, max = 255) =>
  z
    .string({ error: `Поле «${field}» должно быть строкой` })
    .trim()
    .min(1, `Поле «${field}» не может быть пустым`)
    .max(max, `Поле «${field}» слишком длинное`)
    .refine(noNul, NUL_MESSAGE);

const MAX_INT4 = 2_147_483_647;

/** Положительное целое в диапазоне INTEGER PostgreSQL (строго цифры, без "1e3" и "0x10"). */
export const idSchema = z
  .string({ error: 'Идентификатор должен быть целым числом' })
  .regex(/^[1-9]\d{0,9}$/, 'Идентификатор должен быть положительным целым числом')
  .transform(Number)
  .refine((n) => n <= MAX_INT4, 'Идентификатор вне допустимого диапазона');

/** `GET /genres?all=1` - показать и малочисленные жанры. */
export const genresQuerySchema = z.object({
  all: z
    .enum(['1', 'true', '0', 'false'], { error: 'Допустимые значения all: 1, true' })
    .transform((v) => v === '1' || v === 'true')
    .default(false),
});

export const idParamSchema = z.object({ id: idSchema });
export const slugParamSchema = z.object({ slug: slugParam('slug') });

/** Целое в query: только десятичные цифры (без `0x10`, `1e1`, `+5`, `5.`, пробелов и пустой строки). */
const intQuery = (field: string, min: number, max: number) =>
  z
    .string({ error: `Поле «${field}» должно быть целым числом` })
    .regex(/^[0-9]+$/, `Поле «${field}» должно быть целым числом`)
    .transform(Number)
    .pipe(
      z
        .number()
        .min(min, `Поле «${field}» не меньше ${min}`)
        .max(max, `Поле «${field}» не больше ${max}`),
    );

export const catalogPaginationSchema = z.object({
  page: intQuery('page', 1, CATALOG_MAX_PAGE).default(1),
  limit: intQuery('limit', 1, CATALOG_MAX_LIMIT).default(CATALOG_DEFAULT_LIMIT),
});
export type CatalogPagination = z.infer<typeof catalogPaginationSchema>;

export const TRACK_SORTS = ['new', 'popular', 'title'] as const;
export type TrackSort = (typeof TRACK_SORTS)[number];

const sortMessage = (values: readonly string[]) => `Допустимые значения sort: ${values.join(', ')}`;

export const tracksQuerySchema = catalogPaginationSchema.extend({
  genre: slugParam('genre', 100).optional(),
  artist: slugParam('artist').optional(),
  album: idSchema.optional(),
  sort: z.enum(TRACK_SORTS, { error: sortMessage(TRACK_SORTS) }).default('new'),
});
export type TracksQuery = z.infer<typeof tracksQuerySchema>;

/** `GET /genres/:slug/tracks`: только сортировка и пагинация. */
export const genreTracksQuerySchema = catalogPaginationSchema.extend({
  sort: z.enum(TRACK_SORTS, { error: sortMessage(TRACK_SORTS) }).default('new'),
});
export type GenreTracksQuery = z.infer<typeof genreTracksQuerySchema>;

export const ALBUM_SORTS = ['new', 'release', 'title'] as const;
export type AlbumSort = (typeof ALBUM_SORTS)[number];

export const albumsQuerySchema = catalogPaginationSchema.extend({
  artist: slugParam('artist').optional(),
  sort: z.enum(ALBUM_SORTS, { error: sortMessage(ALBUM_SORTS) }).default('new'),
});
export type AlbumsQuery = z.infer<typeof albumsQuerySchema>;

export const ARTIST_SORTS = ['popular', 'name'] as const;
export type ArtistSort = (typeof ARTIST_SORTS)[number];

export const artistsQuerySchema = catalogPaginationSchema.extend({
  sort: z.enum(ARTIST_SORTS, { error: sortMessage(ARTIST_SORTS) }).default('popular'),
});
export type ArtistsQuery = z.infer<typeof artistsQuerySchema>;

export const SEARCH_TYPES = ['track', 'album', 'artist'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** `type=track,album` (или повторяющийся параметр) -> уникальный список типов. */
const searchTypesSchema = z
  .union([z.string(), z.array(z.string())], { error: 'Параметр type должен быть строкой' })
  .transform((value) => (Array.isArray(value) ? value : [value]).flatMap((v) => v.split(',')))
  .pipe(
    z.array(
      z.enum(SEARCH_TYPES, {
        error: `Допустимые значения type: ${SEARCH_TYPES.join(', ')}`,
      }),
    ),
  )
  .transform((types) => [...new Set(types)]);

export const searchQuerySchema = z.object({
  q: z
    .string({ error: 'Поле «q» обязательно' })
    .trim()
    .min(1, 'Введите поисковый запрос')
    .max(SEARCH_MAX_QUERY_LENGTH, `Запрос не длиннее ${SEARCH_MAX_QUERY_LENGTH} символов`)
    .refine(noNul, NUL_MESSAGE),
  type: searchTypesSchema.optional(),
  limit: intQuery('limit', 1, CATALOG_MAX_LIMIT).default(SEARCH_DEFAULT_LIMIT),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;
