import { QueryTypes, type Transaction } from 'sequelize';
import {
  MAX_PLAYLISTS_PER_USER,
  MAX_PLAYLIST_TRACKS,
  type CreatePlaylistInput,
  type PlaylistDetailDto,
  type PlaylistDto,
  type PlaylistEntryDto,
  type UpdatePlaylistInput,
} from '@volna/shared';
import { sequelize } from '../db/sequelize.js';
import { coverUrl } from '../lib/urls.js';
import { HttpError } from '../middleware/errors.js';
import { loadTracks } from './catalog-mapper.js';
import { offsetOf, select, selectIds, selectTotal, trackVisible } from './catalog-sql.js';
import { findPlayableTrack } from './tracks.service.js';

/**
 * Плейлисты. Любое изменение состава/порядка идёт в транзакции под `SELECT ... FOR UPDATE`
 * строки плейлиста: позиции плотные 0..n-1 и не пересекаются при гонках. Создание плейлиста
 * блокирует строку пользователя (лимит 200 плейлистов).
 */

interface PlaylistRow {
  id: number;
  owner_id: number;
  is_public: boolean;
}

interface PlaylistDtoRow {
  id: number;
  title: string;
  description: string | null;
  is_public: boolean;
  cover_key: string | null;
  created_at: Date;
  updated_at: Date;
  track_count: number;
  owner_id: number;
  owner_username: string;
  owner_display_name: string;
  owner_avatar_url: string | null;
}

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Плейлист не найден');

/** DTO плейлистов пачкой, порядок = порядок `ids`. Права доступа проверяет вызывающий. */
export async function loadPlaylists(ids: number[]): Promise<PlaylistDto[]> {
  if (ids.length === 0) return [];
  const rows = await select<PlaylistDtoRow>(
    `SELECT p.id, p.title, p.description, p.is_public, p.cover_key, p.created_at, p.updated_at,
            (SELECT count(*)::int FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
              WHERE pt.playlist_id = p.id AND ${trackVisible('t')}) AS track_count,
            u.id AS owner_id, u.username AS owner_username, u.display_name AS owner_display_name,
            u.avatar_url AS owner_avatar_url
       FROM playlists p JOIN users u ON u.id = p.owner_id
      WHERE p.id IN (:ids)`,
    { ids },
  );
  const byId = new Map(
    rows.map((row): [number, PlaylistDto] => [
      row.id,
      {
        id: row.id,
        title: row.title,
        description: row.description,
        isPublic: row.is_public,
        coverUrl: coverUrl(row.cover_key),
        trackCount: row.track_count,
        owner: {
          id: row.owner_id,
          username: row.owner_username,
          displayName: row.owner_display_name,
          avatarUrl: row.owner_avatar_url,
        },
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      },
    ]),
  );
  return ids.flatMap((id) => {
    const dto = byId.get(id);
    return dto ? [dto] : [];
  });
}

async function loadPlaylist(id: number): Promise<PlaylistDto> {
  const [dto] = await loadPlaylists([id]);
  if (!dto) throw notFound();
  return dto;
}

export async function listOwnPlaylists(
  userId: number,
  page: number,
  limit: number,
): Promise<{ items: PlaylistDto[]; total: number }> {
  const [ids, total] = await Promise.all([
    selectIds(
      `SELECT p.id FROM playlists p WHERE p.owner_id = :userId
        ORDER BY p.created_at DESC, p.id DESC LIMIT :limit OFFSET :offset`,
      { userId, limit, offset: offsetOf(page, limit) },
    ),
    selectTotal('SELECT count(*)::int AS total FROM playlists WHERE owner_id = :userId', {
      userId,
    }),
  ]);
  return { items: await loadPlaylists(ids), total };
}

export async function createPlaylist(
  userId: number,
  input: CreatePlaylistInput,
): Promise<PlaylistDto> {
  const id = await sequelize.transaction(async (transaction) => {
    // сериализует параллельные создания одного пользователя: лимит не обходится гонкой
    await sequelize.query('SELECT id FROM users WHERE id = :userId FOR UPDATE', {
      type: QueryTypes.SELECT,
      replacements: { userId },
      transaction,
    });
    const [count] = await sequelize.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM playlists WHERE owner_id = :userId',
      { type: QueryTypes.SELECT, replacements: { userId }, transaction },
    );
    if ((count?.total ?? 0) >= MAX_PLAYLISTS_PER_USER) {
      throw new HttpError(
        409,
        'PLAYLIST_LIMIT',
        `Можно создать не более ${MAX_PLAYLISTS_PER_USER} плейлистов`,
      );
    }
    const [row] = await sequelize.query<{ id: number }>(
      `INSERT INTO playlists (owner_id, title, description, is_public)
       VALUES (:userId, :title, :description, :isPublic) RETURNING id`,
      {
        type: QueryTypes.SELECT,
        replacements: {
          userId,
          title: input.title,
          description: input.description,
          isPublic: input.isPublic,
        },
        transaction,
      },
    );
    return row!.id;
  });
  return loadPlaylist(id);
}

/** Плейлист, доступный зрителю (свой или публичный); иначе 404. */
async function findAccessible(id: number, viewerId: number | null): Promise<PlaylistRow> {
  const rows = await select<PlaylistRow>(
    'SELECT id, owner_id, is_public FROM playlists WHERE id = :id',
    { id },
  );
  const row = rows[0];
  if (!row || (!row.is_public && row.owner_id !== viewerId)) throw notFound();
  return row;
}

/**
 * Плейлист для записи, строка заблокирована до конца транзакции.
 * Нет или чужой приватный - 404; чужой публичный - 403.
 */
async function lockForWrite(
  id: number,
  userId: number,
  transaction: Transaction,
): Promise<PlaylistRow> {
  const rows = await sequelize.query<PlaylistRow>(
    'SELECT id, owner_id, is_public FROM playlists WHERE id = :id FOR UPDATE',
    { type: QueryTypes.SELECT, replacements: { id }, transaction },
  );
  const row = rows[0];
  if (!row || (!row.is_public && row.owner_id !== userId)) throw notFound();
  if (row.owner_id !== userId) {
    throw new HttpError(403, 'FORBIDDEN', 'Можно изменять только свои плейлисты');
  }
  return row;
}

interface EntryRow {
  id: number;
  track_id: number;
  added_at: Date;
}

async function loadEntries(entries: EntryRow[]): Promise<PlaylistEntryDto[]> {
  const tracks = await loadTracks(entries.map((entry) => entry.track_id));
  const byId = new Map(tracks.map((track) => [track.id, track]));
  return entries.flatMap((entry) => {
    const track = byId.get(entry.track_id);
    return track ? [{ id: entry.id, addedAt: entry.added_at.toISOString(), track }] : [];
  });
}

export async function getPlaylist(id: number, viewerId: number | null): Promise<PlaylistDetailDto> {
  await findAccessible(id, viewerId);
  const [playlist, entries] = await Promise.all([
    loadPlaylist(id),
    select<EntryRow>(
      `SELECT pt.id, pt.track_id, pt.added_at
         FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
        WHERE pt.playlist_id = :id AND ${trackVisible('t')}
        ORDER BY pt.position`,
      { id },
    ),
  ]);
  return { ...playlist, tracks: await loadEntries(entries) };
}

export async function updatePlaylist(
  id: number,
  userId: number,
  patch: UpdatePlaylistInput,
): Promise<PlaylistDto> {
  await sequelize.transaction(async (transaction) => {
    await lockForWrite(id, userId, transaction);
    const sets: string[] = ['updated_at = now()'];
    const replacements: Record<string, unknown> = { id };
    if (patch.title !== undefined) {
      sets.push('title = :title');
      replacements.title = patch.title;
    }
    if (patch.description !== undefined) {
      sets.push('description = :description');
      replacements.description = patch.description;
    }
    if (patch.isPublic !== undefined) {
      sets.push('is_public = :isPublic');
      replacements.isPublic = patch.isPublic;
    }
    await sequelize.query(`UPDATE playlists SET ${sets.join(', ')} WHERE id = :id`, {
      replacements,
      transaction,
    });
  });
  return loadPlaylist(id);
}

export async function deletePlaylist(id: number, userId: number): Promise<void> {
  await sequelize.transaction(async (transaction) => {
    await lockForWrite(id, userId, transaction);
    await sequelize.query('DELETE FROM playlists WHERE id = :id', {
      replacements: { id },
      transaction,
    });
  });
}

/** Добавление в конец. Уже есть - вернуть существующую запись (`created: false`). */
export async function addTrack(
  id: number,
  userId: number,
  trackId: number,
): Promise<{ entry: PlaylistEntryDto; created: boolean }> {
  // права важнее видимости трека: сначала 404/403 по плейлисту, потом 404 по треку
  await sequelize.transaction((transaction) => lockForWrite(id, userId, transaction));
  await findPlayableTrack(trackId);

  const result = await sequelize
    .transaction(async (transaction) => {
      await lockForWrite(id, userId, transaction);
      const existing = await sequelize.query<EntryRow>(
        `SELECT id, track_id, added_at FROM playlist_tracks
        WHERE playlist_id = :id AND track_id = :trackId`,
        { type: QueryTypes.SELECT, replacements: { id, trackId }, transaction },
      );
      if (existing[0]) return { row: existing[0], created: false };

      const [stats] = await sequelize.query<{ total: number; next: number }>(
        `SELECT count(*)::int AS total, COALESCE(max(position) + 1, 0)::int AS next
         FROM playlist_tracks WHERE playlist_id = :id`,
        { type: QueryTypes.SELECT, replacements: { id }, transaction },
      );
      if ((stats?.total ?? 0) >= MAX_PLAYLIST_TRACKS) {
        throw new HttpError(
          409,
          'PLAYLIST_TRACK_LIMIT',
          `В плейлисте может быть не более ${MAX_PLAYLIST_TRACKS} треков`,
        );
      }
      const [inserted] = await sequelize.query<EntryRow>(
        `INSERT INTO playlist_tracks (playlist_id, track_id, position)
       VALUES (:id, :trackId, :position) RETURNING id, track_id, added_at`,
        {
          type: QueryTypes.SELECT,
          replacements: { id, trackId, position: stats?.next ?? 0 },
          transaction,
        },
      );
      await sequelize.query('UPDATE playlists SET updated_at = now() WHERE id = :id', {
        replacements: { id },
        transaction,
      });
      return { row: inserted!, created: true };
    })
    .catch((error: unknown) => {
      // трек удалён между проверкой видимости и вставкой
      if (isForeignKeyViolation(error)) throw new HttpError(404, 'NOT_FOUND', 'Трек не найден');
      throw error;
    });

  const [entry] = await loadEntries([result.row]);
  if (!entry) throw new HttpError(404, 'NOT_FOUND', 'Трек не найден');
  return { entry, created: result.created };
}

function isForeignKeyViolation(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === 'SequelizeForeignKeyConstraintError';
}

export async function removeEntry(id: number, userId: number, entryId: number): Promise<void> {
  await sequelize.transaction(async (transaction) => {
    await lockForWrite(id, userId, transaction);
    const removed = await sequelize.query<{ position: number }>(
      `DELETE FROM playlist_tracks WHERE id = :entryId AND playlist_id = :id RETURNING position`,
      { type: QueryTypes.SELECT, replacements: { id, entryId }, transaction },
    );
    const position = removed[0]?.position;
    if (position === undefined) throw new HttpError(404, 'NOT_FOUND', 'Запись не найдена');
    // уникальность (playlist_id, position) отложенная - сдвиг одним UPDATE безопасен
    await sequelize.query(
      `UPDATE playlist_tracks SET position = position - 1
        WHERE playlist_id = :id AND position > :position`,
      { replacements: { id, position }, transaction },
    );
    await sequelize.query('UPDATE playlists SET updated_at = now() WHERE id = :id', {
      replacements: { id },
      transaction,
    });
  });
}

export async function reorderEntries(
  id: number,
  userId: number,
  entryIds: number[],
): Promise<void> {
  await sequelize.transaction(async (transaction) => {
    await lockForWrite(id, userId, transaction);
    const rows = await sequelize.query<{ id: number; visible: boolean }>(
      `SELECT pt.id, ${trackVisible('t')} AS visible
         FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
        WHERE pt.playlist_id = :id
        ORDER BY pt.position`,
      { type: QueryTypes.SELECT, replacements: { id }, transaction },
    );
    const visible = new Set(rows.filter((r) => r.visible).map((r) => r.id));
    const same = visible.size === entryIds.length && entryIds.every((entry) => visible.has(entry));
    if (!same) {
      throw new HttpError(
        409,
        'PLAYLIST_CHANGED',
        'Состав плейлиста изменился, обновите страницу и повторите',
      );
    }
    // скрытые записи сохраняются, уходя в конец в прежнем порядке
    const order = [...entryIds, ...rows.filter((r) => !r.visible).map((r) => r.id)];
    if (order.length === 0) return;
    await sequelize.query(
      `UPDATE playlist_tracks pt SET position = v.ord - 1
         FROM unnest(ARRAY[:order]::int[]) WITH ORDINALITY AS v(id, ord)
        WHERE pt.id = v.id AND pt.playlist_id = :id`,
      { replacements: { id, order }, transaction },
    );
    await sequelize.query('UPDATE playlists SET updated_at = now() WHERE id = :id', {
      replacements: { id },
      transaction,
    });
  });
}
