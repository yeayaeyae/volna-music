import { QueryTypes, type Transaction } from 'sequelize';
import {
  MAX_PLAYLISTS_PER_USER,
  MAX_PLAYLIST_TRACKS,
  type ImportApplyInput,
  type ImportApplyResult,
} from '@volna/shared';
import { sequelize } from '../db/sequelize.js';
import { HttpError } from '../middleware/errors.js';
import { trackVisible } from './catalog-sql.js';

/**
 * Применение результата переноса: плейлист или лайки пачкой (docs/API.md, Import, apply).
 * Правила те же, что у обычных операций: видимость трека (`trackVisible`), лимиты плейлистов
 * (200 на пользователя, 1000 записей), дизлайк заменяется лайком. Всё - в одной транзакции.
 */

const dedupe = (ids: number[]) => [...new Set(ids)];

/** Видимые треки из `ids`, в порядке `ids`. */
async function visibleInOrder(ids: number[], transaction: Transaction): Promise<number[]> {
  if (ids.length === 0) return [];
  const rows = await sequelize.query<{ id: number }>(
    `SELECT t.id
       FROM unnest(ARRAY[:ids]::int[]) WITH ORDINALITY AS v(id, ord)
       JOIN tracks t ON t.id = v.id
      WHERE ${trackVisible('t')}
      ORDER BY v.ord`,
    { type: QueryTypes.SELECT, replacements: { ids }, transaction },
  );
  return rows.map((row) => row.id);
}

function defaultPlaylistName(now = new Date()): string {
  return `Импорт ${now.toISOString().slice(0, 10)}`;
}

async function applyPlaylist(
  userId: number,
  input: ImportApplyInput,
  transaction: Transaction,
): Promise<ImportApplyResult> {
  const requested = input.trackIds.length;
  // сериализует параллельные создания одного пользователя: лимит плейлистов не обходится гонкой
  await sequelize.query('SELECT id FROM users WHERE id = :userId FOR UPDATE', {
    type: QueryTypes.SELECT,
    replacements: { userId },
    transaction,
  });
  const visible = (await visibleInOrder(dedupe(input.trackIds), transaction)).slice(
    0,
    MAX_PLAYLIST_TRACKS,
  );
  // нечего добавлять: пустой плейлист не создаём
  if (visible.length === 0) return { added: 0, skipped: requested };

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
  const [playlist] = await sequelize.query<{ id: number }>(
    `INSERT INTO playlists (owner_id, title, description, is_public)
     VALUES (:userId, :title, NULL, :isPublic) RETURNING id`,
    {
      type: QueryTypes.SELECT,
      replacements: {
        userId,
        title: input.playlistName ?? defaultPlaylistName(),
        isPublic: input.isPublic,
      },
      transaction,
    },
  );
  const playlistId = playlist!.id;
  await sequelize.query(
    `INSERT INTO playlist_tracks (playlist_id, track_id, position)
     SELECT :playlistId, v.id, (v.ord - 1)::int
       FROM unnest(ARRAY[:ids]::int[]) WITH ORDINALITY AS v(id, ord)`,
    { replacements: { playlistId, ids: visible }, transaction },
  );
  return { playlistId, added: visible.length, skipped: requested - visible.length };
}

async function applyLikes(
  userId: number,
  input: ImportApplyInput,
  transaction: Transaction,
): Promise<ImportApplyResult> {
  const requested = input.trackIds.length;
  const visible = await visibleInOrder(dedupe(input.trackIds), transaction);
  if (visible.length === 0) return { added: 0, skipped: requested };

  const liked = await sequelize.query<{ track_id: number }>(
    'SELECT track_id FROM likes WHERE user_id = :userId AND value = 1 AND track_id IN (:ids)',
    { type: QueryTypes.SELECT, replacements: { userId, ids: visible }, transaction },
  );
  const already = new Set(liked.map((row) => row.track_id));
  const fresh = visible.filter((id) => !already.has(id));
  if (fresh.length === 0) return { added: 0, skipped: requested };

  // как PUT /me/likes/tracks/:id: дизлайк (-1) заменяется лайком
  await sequelize.query(
    `INSERT INTO likes (user_id, track_id, value)
     SELECT :userId, v.id, 1 FROM unnest(ARRAY[:ids]::int[]) AS v(id)
     ON CONFLICT (user_id, track_id) DO UPDATE
       SET value = 1, created_at = now(), updated_at = now()`,
    { replacements: { userId, ids: fresh }, transaction },
  );
  return { added: fresh.length, skipped: requested - fresh.length };
}

export function applyImport(userId: number, input: ImportApplyInput): Promise<ImportApplyResult> {
  return sequelize.transaction((transaction) =>
    input.target === 'playlist'
      ? applyPlaylist(userId, input, transaction)
      : applyLikes(userId, input, transaction),
  );
}
