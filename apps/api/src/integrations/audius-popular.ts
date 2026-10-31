import { QueryTypes, type Sequelize } from 'sequelize';
import { env } from '../config/env.js';
import { AudiusClient } from './audius.js';
import { importAudiusRecords } from './audius-import.js';

/** Если audius-треков уже не меньше этого числа, автоимпорт не запускается (идемпотентность). */
export const AUDIUS_TARGET = 400;
/** Потолок audius-треков при автоимпорте. */
export const AUDIUS_MAX = 500;
export const AUDIUS_TRENDING_LIMIT = 100;
export const AUDIUS_PER_GENRE = 20;
export const AUDIUS_PASS_PAUSE_MS = 2000;
/** Жанры Audius, соответствующие нашему справочнику. */
export const AUDIUS_GENRES = [
  'Pop', 'Rock', 'Electronic', 'Hip-Hop/Rap', 'Jazz', 'Classical', 'Ambient', 'Metal',
  'Folk', 'Soundtrack', 'Reggae', 'Country', 'Blues', 'R&B/Soul', 'Latin', 'Alternative',
];

async function countAudius(sequelize: Sequelize): Promise<number> {
  const [row] = await sequelize.query<{ n: string }>(
    `SELECT count(*) AS n FROM tracks WHERE source = 'audius'`,
    { type: QueryTypes.SELECT },
  );
  return Number(row?.n ?? 0);
}

export interface AudiusPopularOptions {
  sequelize: Sequelize;
  client?: AudiusClient;
  log?: (message: string) => void;
  pauseMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Автоимпорт trending Audius на старте: week и allTime, затем по жанрам, до ~500 треков.
 * Ошибки не пробрасываются, пишутся в лог. Возвращает число новых треков (null - пропущено).
 */
export async function importAudiusPopularIfNeeded(
  options: AudiusPopularOptions,
): Promise<number | null> {
  const log = options.log ?? (() => undefined);
  try {
    const have = await countAudius(options.sequelize);
    if (have >= AUDIUS_TARGET) {
      log(`Audius: в каталоге уже ${have} треков, импорт не нужен`);
      return null;
    }
    const client = options.client ?? new AudiusClient({ minIntervalMs: env.AUDIUS_MIN_INTERVAL_MS });
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const pauseMs = options.pauseMs ?? AUDIUS_PASS_PAUSE_MS;
    const passes: Array<() => Promise<unknown[]>> = [
      () => client.trending({ time: 'week', limit: AUDIUS_TRENDING_LIMIT }),
      () => client.trending({ time: 'allTime', limit: AUDIUS_TRENDING_LIMIT }),
      ...AUDIUS_GENRES.map(
        (genre) => () => client.trending({ time: 'week', genre, limit: AUDIUS_PER_GENRE }),
      ),
    ];
    let imported = 0;
    let first = true;
    for (const pass of passes) {
      if ((await countAudius(options.sequelize)) >= AUDIUS_MAX) break;
      if (!first && pauseMs > 0) await sleep(pauseMs);
      first = false;
      try {
        const saved = await importAudiusRecords(await pass(), {
          sequelize: options.sequelize,
          log,
        });
        imported += saved.filter((s) => s.inserted).length;
      } catch (error) {
        log(`Audius: проход не выполнен (${error instanceof Error ? error.message : 'ошибка'})`);
      }
    }
    log(`Audius: импортировано ${imported} новых треков`);
    return imported;
  } catch (error) {
    log(`Audius: импорт не выполнен (${error instanceof Error ? error.message : 'ошибка'})`);
    return null;
  }
}
