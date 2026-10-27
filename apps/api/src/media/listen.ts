import { QueryTypes } from 'sequelize';
import {
  LISTEN_COUNT_THRESHOLD_SEC,
  LISTEN_DEDUP_WINDOW_SEC,
  type ListenResponse,
  type ListenSourceDto,
} from '@volna/shared';
import { sequelize, Track } from '../models/index.js';

/** Допуск клиентских часов: заявленное время больше `durationSec + 5` - неправдоподобно (накрутка). */
export const LISTEN_DURATION_TOLERANCE_SEC = 5;

export interface RecordListenInput {
  userId: number;
  trackId: number;
  secondsPlayed: number;
  source: ListenSourceDto;
  /** длительность трека; null/0 - неизвестна, тогда действует только порог 30 с */
  durationSec?: number | null;
}

export interface ListenAssessment {
  /** сколько секунд записать в `listens.seconds_played` (не больше длительности трека) */
  secondsPlayed: number;
  /** увеличивать ли `play_count` */
  counted: boolean;
}

/**
 * Оценка прослушивания (чистая функция).
 *  - длительность известна: записываются `min(secondsPlayed, durationSec)` секунд, а заявленное
 *    больше `durationSec + 5` вообще не засчитывается (так не бывает при реальном воспроизведении);
 *  - обычный трек засчитывается при >= 30 с;
 *  - короткий трек (< 30 с) - когда прослушан почти целиком: >= max(1, durationSec - 1).
 */
export function assessListen(secondsPlayed: number, durationSec?: number | null): ListenAssessment {
  const known = typeof durationSec === 'number' && durationSec > 0;
  if (!known) return { secondsPlayed, counted: secondsPlayed >= LISTEN_COUNT_THRESHOLD_SEC };

  const played = Math.min(secondsPlayed, durationSec);
  const plausible = secondsPlayed <= durationSec + LISTEN_DURATION_TOLERANCE_SEC;
  const threshold =
    durationSec < LISTEN_COUNT_THRESHOLD_SEC
      ? Math.max(1, durationSec - 1)
      : LISTEN_COUNT_THRESHOLD_SEC;
  return { secondsPlayed: played, counted: plausible && played >= threshold };
}

/**
 * Записывает прослушивание и (если оно засчитано, см. `assessListen`) увеличивает play_count на 1.
 *
 * Защита от накрутки: для пары (пользователь, трек) запись создаётся не чаще раза в 30 секунд.
 * Проверка, вставка и инкремент идут в одной транзакции под advisory-lock пары (user, track):
 * параллельные запросы выстраиваются в очередь, поэтому ни дубль записи, ни двойной инкремент невозможны.
 * Сам инкремент - один `UPDATE tracks SET play_count = play_count + 1` без read-modify-write.
 */
export async function recordListen(input: RecordListenInput): Promise<ListenResponse> {
  const { userId, trackId, source } = input;
  const { secondsPlayed, counted } = assessListen(input.secondsPlayed, input.durationSec);
  return sequelize.transaction(async (transaction) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(:userId, :trackId)', {
      replacements: { userId, trackId },
      type: QueryTypes.SELECT,
      transaction,
    });

    const recent = await sequelize.query(
      `SELECT 1 FROM listens
       WHERE user_id = :userId AND track_id = :trackId
         AND listened_at > clock_timestamp() - make_interval(secs => :windowSec)
       LIMIT 1`,
      {
        replacements: { userId, trackId, windowSec: LISTEN_DEDUP_WINDOW_SEC },
        type: QueryTypes.SELECT,
        transaction,
      },
    );
    if (recent.length > 0) return { recorded: false, counted: false };

    await sequelize.query(
      `INSERT INTO listens (user_id, track_id, listened_at, seconds_played, source)
       VALUES (:userId, :trackId, clock_timestamp(), :secondsPlayed, :source)`,
      { replacements: { userId, trackId, secondsPlayed, source }, transaction },
    );

    if (counted) {
      await Track.increment('playCount', { by: 1, where: { id: trackId }, transaction });
    }
    return { recorded: true, counted };
  });
}
