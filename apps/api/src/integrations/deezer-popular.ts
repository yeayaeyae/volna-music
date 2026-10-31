import { QueryTypes, type Sequelize } from 'sequelize';
import { env } from '../config/env.js';
import { DEEZER_GENRES, DeezerClient } from './deezer.js';
import { importDeezerRecords } from './deezer-import.js';

/** Если deezer-треков уже не меньше этого числа, автоимпорт не запускается (идемпотентность). */
export const DEEZER_TARGET = 500;
/** Потолок deezer-треков при автоимпорте. */
export const DEEZER_MAX = 600;
export const DEEZER_CHART_LIMIT = 100;
export const DEEZER_PER_GENRE = 50;
/** Лимит Deezer - 50 запросов за 5 с; проходов немного, пауза с запасом. */
export const DEEZER_PASS_PAUSE_MS = 300;

async function countDeezer(sequelize: Sequelize): Promise<number> {
  const [row] = await sequelize.query<{ n: string }>(
    `SELECT count(*) AS n FROM tracks WHERE source = 'deezer'`,
    { type: QueryTypes.SELECT },
  );
  return Number(row?.n ?? 0);
}

export interface DeezerPopularOptions {
  sequelize: Sequelize;
  client?: DeezerClient;
  log?: (message: string) => void;
  pauseMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Автоимпорт чартов Deezer на старте: общий /chart/0 и чарты жанров, до ~600 треков.
 * Ошибки не пробрасываются, пишутся в лог. Возвращает число новых треков (null - пропущено).
 */
export async function importDeezerPopularIfNeeded(
  options: DeezerPopularOptions,
): Promise<number | null> {
  const log = options.log ?? (() => undefined);
  try {
    const have = await countDeezer(options.sequelize);
    if (have >= DEEZER_TARGET) {
      log(`Deezer: в каталоге уже ${have} треков, импорт не нужен`);
      return null;
    }
    const client = options.client ?? new DeezerClient({ minIntervalMs: env.DEEZER_MIN_INTERVAL_MS });
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const pauseMs = options.pauseMs ?? DEEZER_PASS_PAUSE_MS;
    const passes: Array<{ genre?: string; run: () => Promise<unknown[]> }> = [
      { run: () => client.chart(0, DEEZER_CHART_LIMIT) },
      ...DEEZER_GENRES.map((g) => ({
        genre: g.slug,
        run: () => client.chart(g.id, DEEZER_PER_GENRE),
      })),
    ];
    let imported = 0;
    let first = true;
    for (const pass of passes) {
      if ((await countDeezer(options.sequelize)) >= DEEZER_MAX) break;
      if (!first && pauseMs > 0) await sleep(pauseMs);
      first = false;
      try {
        const saved = await importDeezerRecords(await pass.run(), {
          sequelize: options.sequelize,
          ...(pass.genre && { genre: pass.genre }),
          log,
        });
        imported += saved.filter((s) => s.inserted).length;
      } catch (error) {
        log(`Deezer: проход не выполнен (${error instanceof Error ? error.message : 'ошибка'})`);
      }
    }
    log(`Deezer: импортировано ${imported} новых треков`);
    return imported;
  } catch (error) {
    log(`Deezer: импорт не выполнен (${error instanceof Error ? error.message : 'ошибка'})`);
    return null;
  }
}
