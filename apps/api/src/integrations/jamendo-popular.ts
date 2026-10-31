import { env } from '../config/env.js';
import { QueryTypes, type Sequelize } from 'sequelize';
import type { Storage } from '../media/storage-types.js';
import { importJamendo, type ImportReport } from './jamendo-import.js';
import { JamendoClient } from './jamendo.js';

/** Если jamendo-треков уже не меньше этого числа, автоимпорт не запускается (идемпотентность). */
export const POPULAR_TARGET = 900;
/** Жёсткий потолок jamendo-треков в каталоге при автоимпорте. */
export const POPULAR_MAX = 1100;
/** Общие популярные + по жанрам (теги Jamendo). */
export const POPULAR_GENERAL = 200;
export const GENRE_TAGS = [
  'pop', 'rock', 'electronic', 'hiphop', 'jazz', 'classical',
  'ambient', 'metal', 'folk', 'lounge', 'soundtrack', 'reggae',
  'country', 'blues', 'rnb', 'latin',
];
export const PER_GENRE = 50;
/** Пауза между проходами, чтобы не долбить Jamendo и диск подряд. */
export const PASS_PAUSE_MS = 3000;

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
  /** пауза между проходами, мс (в тестах 0) */
  pauseMs?: number;
  /** потолок jamendo-треков (по умолчанию JAMENDO_MAX_TRACKS) */
  maxTracks?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Автоимпорт популярного на старте: без ключа или при >= 900 jamendo-треков ничего не делает.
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
    const cap = Math.min(POPULAR_MAX, options.maxTracks ?? env.JAMENDO_MAX_TRACKS);
    if (have >= Math.min(POPULAR_TARGET, cap)) {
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
      audioCopied: 0, coversCopied: 0, thumbsCopied: 0, avatarsCopied: 0, failed: 0, requests: 0,
    };
    const passes: Array<{ popular: boolean; genres: string[]; limit: number }> = [
      { popular: true, genres: [], limit: POPULAR_GENERAL },
      ...GENRE_TAGS.map((g) => ({ popular: false, genres: [g], limit: PER_GENRE })),
    ];
    let attempted = 0;
    let failedPasses = 0;
    let lastError = 'ошибка';
    const pauseMs = options.pauseMs ?? PASS_PAUSE_MS;
    const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let first = true;
    for (const pass of passes) {
      if (!first && pauseMs > 0) await sleep(pauseMs);
      first = false;
      const room = cap - (await countJamendo(options.sequelize));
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
      total.thumbsCopied += report.thumbsCopied;
      total.avatarsCopied += report.avatarsCopied;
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
