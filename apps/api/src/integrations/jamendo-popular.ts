import { QueryTypes, type Sequelize } from 'sequelize';
import type { Storage } from '../media/storage-types.js';
import { importJamendo, type ImportReport } from './jamendo-import.js';
import { JamendoClient } from './jamendo.js';

/** Если jamendo-треков уже не меньше этого числа, автоимпорт не запускается (идемпотентность). */
export const POPULAR_TARGET = 200;
/** Жёсткий потолок jamendo-треков в каталоге при автоимпорте. */
export const POPULAR_MAX = 250;
/** Общие популярные + по жанрам (теги Jamendo). */
export const POPULAR_GENERAL = 60;
export const GENRE_TAGS = [
  'pop', 'rock', 'electronic', 'hiphop', 'jazz', 'classical',
  'ambient', 'metal', 'folk', 'lounge', 'soundtrack', 'reggae',
];
export const PER_GENRE = 20;

async function countJamendo(sequelize: Sequelize): Promise<number> {
  const [row] = await sequelize.query<{ n: string }>(
    `SELECT count(*) AS n FROM tracks WHERE source = 'jamendo'`,
    { type: QueryTypes.SELECT },
  );
  return Number(row?.n ?? 0);
}

export interface PopularOptions {
  clientId: string;
  minIntervalMs?: number;
  sequelize: Sequelize;
  storage: Storage;
  log?: (message: string) => void;
  /** подмена клиента (тесты) */
  client?: JamendoClient;
  fetch?: typeof fetch;
}

/**
 * Автоимпорт популярного на старте: без ключа или при >= 200 jamendo-треков ничего не делает.
 * Аудио не копируется (внешний audio_url), копируются только обложки. Ошибки не пробрасываются:
 * пишется только их сообщение (ключ в него не попадает).
 */
export async function importPopularIfNeeded(
  options: PopularOptions,
): Promise<ImportReport | null> {
  const log = options.log ?? (() => undefined);
  if (!options.clientId) {
    log('Jamendo: JAMENDO_CLIENT_ID не задан, импорт популярного пропущен');
    return null;
  }
  try {
    const have = await countJamendo(options.sequelize);
    if (have >= POPULAR_TARGET) {
      log(`Jamendo: в каталоге уже ${have} треков, импорт не нужен`);
      return null;
    }
    const client =
      options.client ??
      new JamendoClient({
        clientId: options.clientId,
        ...(options.minIntervalMs === undefined ? {} : { minIntervalMs: options.minIntervalMs }),
      });
    log(`Jamendo: импорт популярного и жанров (в каталоге ${have}, потолок ${POPULAR_MAX})`);
    const total: ImportReport = {
      imported: 0, updated: 0, skipped: 0,
      skippedReasons: { license: 0, noAudio: 0, invalid: 0 },
      audioCopied: 0, coversCopied: 0, failed: 0, requests: 0,
    };
    const passes: Array<{ popular: boolean; genres: string[]; limit: number }> = [
      { popular: true, genres: [], limit: POPULAR_GENERAL },
      ...GENRE_TAGS.map((g) => ({ popular: false, genres: [g], limit: PER_GENRE })),
    ];
    let attempted = 0;
    let failedPasses = 0;
    let lastError = 'ошибка';
    for (const pass of passes) {
      const room = POPULAR_MAX - (await countJamendo(options.sequelize));
      if (room <= 0) break;
      let report: ImportReport;
      attempted += 1;
      try {
        report = await importJamendo({
          client,
          sequelize: options.sequelize,
          storage: options.storage,
          popular: pass.popular,
          genres: pass.genres,
          // новых треков не больше, чем осталось до потолка
          limit: Math.min(pass.limit, room),
          order: 'popularity_total',
          copyAudio: false,
          ...(options.fetch ? { fetch: options.fetch } : {}),
          log,
        });
      } catch (error) {
        // сбой одного жанра не отменяет остальные
        log(`Jamendo: проход ${pass.genres[0] ?? 'popular'} не выполнен (${error instanceof Error ? error.message : 'ошибка'})`);
        failedPasses += 1;
        lastError = error instanceof Error ? error.message : 'ошибка';
        continue;
      }
      total.imported += report.imported;
      total.updated += report.updated;
      total.skipped += report.skipped;
      total.failed += report.failed;
      total.coversCopied += report.coversCopied;
      total.requests += report.requests;
    }
    if (attempted > 0 && failedPasses === attempted) {
      log(`Jamendo: импорт не выполнен (${lastError})`);
      return null;
    }
    const report = total;
    log(
      `Jamendo: импортировано ${report.imported}, обновлено ${report.updated}, пропущено ${report.skipped}, ошибок ${report.failed}`,
    );
    return report;
  } catch (error) {
    log(`Jamendo: импорт не выполнен (${error instanceof Error ? error.message : 'ошибка'})`);
    return null;
  }
}
