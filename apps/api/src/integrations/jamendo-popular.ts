import { QueryTypes, type Sequelize } from 'sequelize';
import type { Storage } from '../media/storage-types.js';
import { importJamendo, type ImportReport } from './jamendo-import.js';
import { JamendoClient } from './jamendo.js';

/** Сколько jamendo-треков держим в каталоге при автоимпорте на старте. */
export const POPULAR_TARGET = 60;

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
 * Автоимпорт популярного на старте: без ключа или при >= 60 jamendo-треков ничего не делает.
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
    const [row] = await options.sequelize.query<{ n: string }>(
      `SELECT count(*) AS n FROM tracks WHERE source = 'jamendo'`,
      { type: QueryTypes.SELECT },
    );
    const have = Number(row?.n ?? 0);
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
    log(`Jamendo: импорт ${POPULAR_TARGET} популярных треков (в каталоге ${have})`);
    const report = await importJamendo({
      client,
      sequelize: options.sequelize,
      storage: options.storage,
      popular: true,
      limit: POPULAR_TARGET,
      order: 'popularity_total',
      copyAudio: false,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      log,
    });
    log(
      `Jamendo: импортировано ${report.imported}, обновлено ${report.updated}, пропущено ${report.skipped}, ошибок ${report.failed}`,
    );
    return report;
  } catch (error) {
    log(`Jamendo: импорт не выполнен (${error instanceof Error ? error.message : 'ошибка'})`);
    return null;
  }
}
