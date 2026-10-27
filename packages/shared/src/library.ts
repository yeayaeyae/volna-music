import { z } from 'zod';
import { VISIBLE_CHAR } from './auth.js';
import { idSchema, type AlbumDto, type ArtistDto, type TrackDto } from './catalog.js';
import type { ListenSourceDto } from './media.js';

// DTO и схемы личной библиотеки (контракт: docs/API.md, раздел Library).

export const PLAYLIST_TITLE_MAX = 100;
export const PLAYLIST_DESCRIPTION_MAX = 500;
/** Плейлистов у одного пользователя. */
export const MAX_PLAYLISTS_PER_USER = 200;
/** Записей в одном плейлисте. */
export const MAX_PLAYLIST_TRACKS = 1000;
/** Сколько id принимает `check`. */
export const LIKES_CHECK_MAX_IDS = 100;
/** Сколько элементов каждого блока отдаёт `GET /me/collection`. */
export const COLLECTION_PREVIEW_SIZE = 6;

const MAX_INT4 = 2_147_483_647;

export const LIKE_KINDS = ['tracks', 'albums', 'artists', 'playlists'] as const;
export type LikeKind = (typeof LIKE_KINDS)[number];

// ---------- DTO ----------

export interface PlaylistOwnerDto {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface PlaylistDto {
  id: number;
  title: string;
  description: string | null;
  isPublic: boolean;
  coverUrl: string | null;
  /** число видимых треков */
  trackCount: number;
  owner: PlaylistOwnerDto;
  createdAt: string;
  updatedAt: string;
}

export interface PlaylistEntryDto {
  /** id вхождения трека в плейлист (entryId) */
  id: number;
  addedAt: string;
  track: TrackDto;
}

export interface PlaylistDetailDto extends PlaylistDto {
  tracks: PlaylistEntryDto[];
}

export interface HistoryItemDto {
  /** id последнего прослушивания серии */
  id: number;
  track: TrackDto;
  listenedAt: string;
  secondsPlayed: number;
  source: ListenSourceDto;
  /** сколько подряд идущих прослушиваний схлопнуто в запись (>= 1) */
  repeatCount: number;
}

export interface CollectionBlock<T> {
  total: number;
  items: T[];
}

export interface CollectionDto {
  tracks: CollectionBlock<TrackDto>;
  albums: CollectionBlock<AlbumDto>;
  artists: CollectionBlock<ArtistDto>;
  playlists: CollectionBlock<PlaylistDto>;
  savedPlaylists: CollectionBlock<PlaylistDto>;
}

/** `{ "<id>": boolean }` */
export type LikesCheckDto = Record<string, boolean>;

// ---------- схемы ----------

const idNumber = (field: string) =>
  z
    .number({ error: `Поле «${field}» должно быть целым числом` })
    .int(`Поле «${field}» должно быть целым числом`)
    .min(1, `Поле «${field}» должно быть положительным`)
    .max(MAX_INT4, `Поле «${field}» вне допустимого диапазона`);

export const playlistTitleSchema = z
  .string({ error: 'Поле «название» обязательно' })
  .trim()
  .min(1, 'Укажите название плейлиста')
  .max(PLAYLIST_TITLE_MAX, `Название не длиннее ${PLAYLIST_TITLE_MAX} символов`)
  .refine((v) => !/\p{Cc}/u.test(v), 'Название содержит недопустимые символы')
  .refine((v) => VISIBLE_CHAR.test(v), 'Название должно содержать хотя бы один видимый символ');

/** Перевод строки и табуляция допустимы, остальные управляющие символы (в т. ч. NUL) - нет. */
const CONTROL_CHAR = /\p{Cc}/u;

export const playlistDescriptionSchema = z
  .string({ error: 'Описание должно быть строкой' })
  .trim()
  .max(PLAYLIST_DESCRIPTION_MAX, `Описание не длиннее ${PLAYLIST_DESCRIPTION_MAX} символов`)
  .refine(
    (v) => !CONTROL_CHAR.test(v.replace(/[\n\r\t]/g, '')),
    'Описание содержит недопустимые символы',
  )
  // пустое описание = «без описания»
  .transform((v) => (v === '' ? null : v));

export const createPlaylistSchema = z.object({
  title: playlistTitleSchema,
  description: playlistDescriptionSchema.nullish().transform((v) => v ?? null),
  isPublic: z.boolean({ error: 'Поле «isPublic» должно быть boolean' }).default(false),
});
export type CreatePlaylistInput = z.infer<typeof createPlaylistSchema>;

export const updatePlaylistSchema = z
  .object({
    title: playlistTitleSchema.optional(),
    description: playlistDescriptionSchema.nullable().optional(),
    isPublic: z.boolean({ error: 'Поле «isPublic» должно быть boolean' }).optional(),
  })
  .refine((v) => v.title !== undefined || v.description !== undefined || v.isPublic !== undefined, {
    message: 'Передайте хотя бы одно поле: title, description или isPublic',
  });
export type UpdatePlaylistInput = z.infer<typeof updatePlaylistSchema>;

export const addPlaylistTrackSchema = z.object({ trackId: idNumber('trackId') });
export type AddPlaylistTrackInput = z.infer<typeof addPlaylistTrackSchema>;

export const reorderPlaylistSchema = z.object({
  entryIds: z
    .array(idNumber('entryIds'), { error: 'Поле «entryIds» должно быть массивом' })
    .max(MAX_PLAYLIST_TRACKS, `Не более ${MAX_PLAYLIST_TRACKS} записей`)
    .refine((ids) => new Set(ids).size === ids.length, 'Записи в entryIds не должны повторяться'),
});
export type ReorderPlaylistInput = z.infer<typeof reorderPlaylistSchema>;

export const likesCheckSchema = z.object({
  ids: z
    .array(idNumber('ids'), { error: 'Поле «ids» должно быть массивом' })
    .min(1, 'Передайте хотя бы один id')
    .max(LIKES_CHECK_MAX_IDS, `Не более ${LIKES_CHECK_MAX_IDS} id за запрос`),
});
export type LikesCheckInput = z.infer<typeof likesCheckSchema>;

export const playlistEntryParamsSchema = z.object({ id: idSchema, entryId: idSchema });
