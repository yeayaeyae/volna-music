import type { LikeKind, LikesCheckDto } from '@volna/shared';
import { sequelize } from '../db/sequelize.js';
import { HttpError } from '../middleware/errors.js';
import { loadAlbums, loadArtists, loadTracks } from './catalog-mapper.js';
import {
  albumVisible,
  offsetOf,
  select,
  selectIds,
  selectTotal,
  trackVisible,
} from './catalog-sql.js';
import { loadPlaylists } from './playlists.service.js';

/**
 * Лайки, подписки и сохранённое: один код на четыре вида сущностей (tracks / albums / artists /
 * playlists). Видимость целей - общие правила каталога (`trackVisible`, `albumVisible`, ...).
 * Алиасы в SQL: `x` - строка связи, `e` - целевая сущность, `ar` - артист альбома.
 */

interface KindConfig {
  /** таблица связи */
  table: string;
  userCol: string;
  idCol: string;
  /** дополнительное условие на строку связи */
  linkWhere?: string;
  /** FROM-фрагмент сущности без связи (для проверки цели): `tracks e` */
  entityFrom: string;
  /** JOIN-фрагмент сущности к связи `x` */
  entityJoin: string;
  /** условие видимости сущности `e` для пользователя `:userId` */
  visible: string;
  notFoundMessage: string;
}

const KINDS: Record<LikeKind, KindConfig> = {
  tracks: {
    table: 'likes',
    userCol: 'user_id',
    idCol: 'track_id',
    linkWhere: 'x.value = 1',
    entityFrom: 'tracks e',
    entityJoin: 'JOIN tracks e ON e.id = x.track_id',
    visible: trackVisible('e'),
    notFoundMessage: 'Трек не найден',
  },
  albums: {
    table: 'saved_albums',
    userCol: 'user_id',
    idCol: 'album_id',
    entityFrom: 'albums e JOIN artists ar ON ar.id = e.artist_id',
    entityJoin: 'JOIN albums e ON e.id = x.album_id JOIN artists ar ON ar.id = e.artist_id',
    visible: albumVisible('e', 'ar'),
    notFoundMessage: 'Альбом не найден',
  },
  artists: {
    table: 'follows',
    userCol: 'follower_id',
    idCol: 'artist_id',
    entityFrom: 'artists e',
    entityJoin: 'JOIN artists e ON e.id = x.artist_id',
    visible: 'e.deleted_at IS NULL',
    notFoundMessage: 'Артист не найден',
  },
  playlists: {
    table: 'saved_playlists',
    userCol: 'user_id',
    idCol: 'playlist_id',
    entityFrom: 'playlists e',
    entityJoin: 'JOIN playlists e ON e.id = x.playlist_id',
    visible: '(e.is_public OR e.owner_id = :userId)',
    notFoundMessage: 'Плейлист не найден',
  },
};

const PUT_SQL: Record<LikeKind, string> = {
  // дизлайк (-1) заменяется лайком; повторный лайк ничего не меняет
  tracks: `INSERT INTO likes (user_id, track_id, value) VALUES (:userId, :id, 1)
    ON CONFLICT (user_id, track_id) DO UPDATE
      SET value = 1,
          created_at = CASE WHEN likes.value = 1 THEN likes.created_at ELSE now() END,
          updated_at = CASE WHEN likes.value = 1 THEN likes.updated_at ELSE now() END`,
  albums: `INSERT INTO saved_albums (user_id, album_id) VALUES (:userId, :id) ON CONFLICT DO NOTHING`,
  artists: `INSERT INTO follows (follower_id, artist_id) VALUES (:userId, :id) ON CONFLICT DO NOTHING`,
  playlists: `INSERT INTO saved_playlists (user_id, playlist_id) VALUES (:userId, :id) ON CONFLICT DO NOTHING`,
};

async function loadByKind(kind: LikeKind, ids: number[]): Promise<unknown[]> {
  switch (kind) {
    case 'tracks':
      return loadTracks(ids);
    case 'albums':
      return loadAlbums(ids);
    case 'artists':
      // подписаться можно и на артиста без видимых треков
      return loadArtists(ids, false);
    case 'playlists':
      return loadPlaylists(ids);
  }
}

export async function putLike(kind: LikeKind, userId: number, id: number): Promise<void> {
  const cfg = KINDS[kind];
  const target = await select<{ id: number; owner_id?: number }>(
    `SELECT e.id${kind === 'playlists' ? ', e.owner_id' : ''}
       FROM ${cfg.entityFrom} WHERE e.id = :id AND ${cfg.visible}`,
    { id, userId },
  );
  const row = target[0];
  if (!row) throw new HttpError(404, 'NOT_FOUND', cfg.notFoundMessage);
  if (kind === 'playlists' && row.owner_id === userId) {
    throw new HttpError(409, 'CANNOT_SAVE_OWN_PLAYLIST', 'Свой плейлист уже в вашей коллекции');
  }
  try {
    await sequelize.query(PUT_SQL[kind], { replacements: { userId, id } });
  } catch (error) {
    // цель удалена между проверкой и вставкой
    if ((error as { name?: string } | null)?.name === 'SequelizeForeignKeyConstraintError') {
      throw new HttpError(404, 'NOT_FOUND', cfg.notFoundMessage);
    }
    throw error;
  }
}

/** Снять можно всегда (цель могла стать невидимой): идемпотентно. */
export async function deleteLike(kind: LikeKind, userId: number, id: number): Promise<void> {
  const cfg = KINDS[kind];
  await sequelize.query(
    `DELETE FROM ${cfg.table} x
      WHERE x.${cfg.userCol} = :userId AND x.${cfg.idCol} = :id
        ${cfg.linkWhere ? `AND ${cfg.linkWhere}` : ''}`,
    { replacements: { userId, id } },
  );
}

function fromWhere(cfg: KindConfig): string {
  return `FROM ${cfg.table} x ${cfg.entityJoin}
    WHERE x.${cfg.userCol} = :userId ${cfg.linkWhere ? `AND ${cfg.linkWhere}` : ''}
      AND ${cfg.visible}`;
}

export async function listLikes<T = unknown>(
  kind: LikeKind,
  userId: number,
  page: number,
  limit: number,
): Promise<{ items: T[]; total: number }> {
  const cfg = KINDS[kind];
  const where = fromWhere(cfg);
  const [ids, total] = await Promise.all([
    selectIds(
      `SELECT e.id ${where} ORDER BY x.created_at DESC, e.id DESC LIMIT :limit OFFSET :offset`,
      { userId, limit, offset: offsetOf(page, limit) },
    ),
    selectTotal(`SELECT count(*)::int AS total ${where}`, { userId }),
  ]);
  return { items: (await loadByKind(kind, ids)) as T[], total };
}

export async function checkLikes(
  kind: LikeKind,
  userId: number,
  ids: number[],
): Promise<LikesCheckDto> {
  const cfg = KINDS[kind];
  const unique = [...new Set(ids)];
  const liked = new Set(
    await selectIds(`SELECT e.id ${fromWhere(cfg)} AND e.id IN (:ids)`, { userId, ids: unique }),
  );
  return Object.fromEntries(unique.map((id) => [String(id), liked.has(id)]));
}
