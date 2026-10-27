import type { HistoryItemDto, ListenSourceDto } from '@volna/shared';
import { loadTracks } from './catalog-mapper.js';
import { offsetOf, select, selectTotal, trackVisible } from './catalog-sql.js';

/**
 * История прослушиваний (таблица listens). Подряд идущие прослушивания одного трека (в хронологии
 * пользователя, по видимым трекам) схлопываются в одну запись: берётся последнее прослушивание
 * серии, `repeat_count` - размер серии. Серии находятся оконными функциями: `starts = 1`, когда
 * трек отличается от предыдущего, нарастающая сумма даёт номер серии.
 */
const RUNS_CTE = `
  WITH v AS (
    SELECT l.id, l.track_id, l.listened_at, l.seconds_played, l.source,
           CASE WHEN l.track_id = lag(l.track_id) OVER w THEN 0 ELSE 1 END AS starts
      FROM listens l JOIN tracks t ON t.id = l.track_id
     WHERE l.user_id = :userId AND ${trackVisible('t')}
    WINDOW w AS (ORDER BY l.listened_at, l.id)
  ), g AS (
    SELECT *, sum(starts) OVER (ORDER BY listened_at, id) AS grp FROM v
  ), runs AS (
    SELECT id, track_id, listened_at, seconds_played, source,
           row_number() OVER (PARTITION BY grp ORDER BY listened_at DESC, id DESC) AS rn,
           (count(*) OVER (PARTITION BY grp))::int AS repeat_count
      FROM g
  )`;

interface RunRow {
  id: number;
  track_id: number;
  listened_at: Date;
  seconds_played: number;
  source: ListenSourceDto;
  repeat_count: number;
}

export async function listHistory(
  userId: number,
  page: number,
  limit: number,
): Promise<{ items: HistoryItemDto[]; total: number }> {
  const [rows, total] = await Promise.all([
    select<RunRow>(
      `${RUNS_CTE}
       SELECT id, track_id, listened_at, seconds_played, source, repeat_count
         FROM runs WHERE rn = 1
        ORDER BY listened_at DESC, id DESC LIMIT :limit OFFSET :offset`,
      { userId, limit, offset: offsetOf(page, limit) },
    ),
    selectTotal(`${RUNS_CTE} SELECT count(*)::int AS total FROM runs WHERE rn = 1`, { userId }),
  ]);
  const tracks = await loadTracks(rows.map((row) => row.track_id));
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const items = rows.flatMap((row): HistoryItemDto[] => {
    const track = byId.get(row.track_id);
    return track
      ? [
          {
            id: row.id,
            track,
            listenedAt: row.listened_at.toISOString(),
            secondsPlayed: row.seconds_played,
            source: row.source,
            repeatCount: row.repeat_count,
          },
        ]
      : [];
  });
  return { items, total };
}
