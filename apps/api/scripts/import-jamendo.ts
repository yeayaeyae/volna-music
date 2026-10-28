// Импорт CC-треков Jamendo в каталог.
//   npm run import:jamendo -w @volna/api -- --genre rock --limit 50
//   npm run import:jamendo -w @volna/api -- --genre rock,pop --limit 30 --copy-audio
//   npm run import:jamendo -w @volna/api -- --genre jazz --dry-run
//   npm run import:jamendo -w @volna/api -- --popular --limit 60
// Нужен JAMENDO_CLIENT_ID в .env (https://devportal.jamendo.com). Ключ в вывод не попадает.
import { parseArgs } from 'node:util';
import { env } from '../src/config/env.js';
import { sequelize } from '../src/db/sequelize.js';
import { importJamendo } from '../src/integrations/jamendo-import.js';
import { JamendoClient, JamendoError } from '../src/integrations/jamendo.js';
import { getStorage } from '../src/media/storage.js';

const HELP = `Использование: npm run import:jamendo -w @volna/api -- (--genre <тег> | --popular) [--limit 50] [--copy-audio] [--dry-run]

  --genre <тег>     жанр Jamendo (rock, pop, jazz...); можно повторять или через запятую. Обязателен без --popular
  --popular         самые популярные треки без жанрового фильтра (вместо --genre)
  --limit <n>       сколько подходящих треков принять на жанр (по умолчанию 50)
  --order <поле>    сортировка Jamendo (по умолчанию popularity_total)
  --copy-audio      скачать mp3 в хранилище (иначе сохраняется внешняя ссылка на аудио)
  --dry-run         ничего не записывать, только показать отчёт
  --help            эта справка`;

const { values } = parseArgs({
  options: {
    genre: { type: 'string', multiple: true },
    popular: { type: 'boolean', default: false },
    limit: { type: 'string', default: '50' },
    order: { type: 'string', default: 'popularity_total' },
    'copy-audio': { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
});

async function main(): Promise<number> {
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  const genres = (values.genre ?? [])
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean);
  const limit = Number(values.limit);
  if ((genres.length === 0 && !values.popular) || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
    console.error(`Укажите --genre (или --popular) и целый --limit от 1 до 1000.\n\n${HELP}`);
    return 2;
  }
  if (!env.JAMENDO_CLIENT_ID) {
    console.error(
      'Не задан JAMENDO_CLIENT_ID (см. .env.example). Ключ: https://devportal.jamendo.com',
    );
    return 2;
  }

  const client = new JamendoClient({
    clientId: env.JAMENDO_CLIENT_ID,
    minIntervalMs: env.JAMENDO_MIN_INTERVAL_MS,
  });
  const storage = getStorage();
  console.log(
    `Импорт Jamendo: ${values.popular ? 'популярное' : `жанры ${genres.join(', ')}`}, лимит ${limit}${values.popular ? '' : '/жанр'}, ` +
      `аудио: ${values['copy-audio'] ? 'копирование' : 'внешняя ссылка'}, хранилище: ${storage.driver}` +
      (values['dry-run'] ? ' (dry-run)' : ''),
  );

  const report = await importJamendo({
    client,
    sequelize,
    storage,
    genres,
    popular: values.popular,
    limit,
    order: values.order,
    copyAudio: values['copy-audio'],
    dryRun: values['dry-run'],
    log: (message) => console.log(message),
  });
  console.log(JSON.stringify(report, null, 2));
  return report.failed > 0 ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof JamendoError) {
    console.error(`Ошибка Jamendo (${error.kind}): ${error.message}`);
    process.exitCode = error.kind === 'auth' ? 3 : 4;
  } else {
    console.error('Импорт не выполнен:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
} finally {
  await sequelize.close();
}
