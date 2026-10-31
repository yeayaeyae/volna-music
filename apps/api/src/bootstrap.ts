// Подготовка контейнера к запуску (infra/render/start.sh), без sequelize-cli и tsx:
//   node dist/bootstrap.js migrate  - применить миграции
//   node dist/bootstrap.js seed     - жанры, первый администратор (если задан), демо-каталог
// Сид пользователей с известным паролем (seeders/*-dev-users.cjs) здесь не запускается никогда.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { QueryInterface } from 'sequelize';
import { env } from './config/env.js';
import { migrateUp } from './db/migrate.js';
import { sequelize } from './db/sequelize.js';
import { importPopularIfNeeded } from './integrations/jamendo-popular.js';
import { seedDemoCatalog, unpublishDemoCatalog } from './media/demo/seed.js';
import { runSeedSteps } from './seed-order.js';
import { getStorage } from './media/storage.js';

const require = createRequire(import.meta.url);
// dist/bootstrap.js и src/bootstrap.ts лежат на одном уровне относительно каталогов migrations/seeders
const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(apiDir, 'migrations');
const seedersDir = path.join(apiDir, 'seeders');

/** Сиды, безопасные в production: жанры и администратор из ADMIN_EMAIL/ADMIN_PASSWORD. */
const SAFE_SEEDERS = ['20261023000001-genres.cjs', '20261023000003-admin.cjs'];

async function migrate(): Promise<void> {
  const applied = await migrateUp(sequelize, migrationsDir);
  console.log(
    applied.length > 0 ? `Миграции применены: ${applied.join(', ')}` : 'Миграции: нечего применять',
  );
}

async function seed(): Promise<void> {
  const queryInterface: QueryInterface = sequelize.getQueryInterface();
  const storage = getStorage();
  await runSeedSteps({
    // каталог Jamendo заморожен: автоимпорт только при JAMENDO_AUTOIMPORT=1
    hasJamendoKey: Boolean(env.JAMENDO_CLIENT_ID) && env.JAMENDO_AUTOIMPORT,
    // популярное из Jamendo первым: каталог появляется за 1-2 минуты; ошибки только логируются
    jamendo: () =>
      importPopularIfNeeded({
        clientId: env.JAMENDO_CLIENT_ID,
        minIntervalMs: env.JAMENDO_MIN_INTERVAL_MS,
        sequelize,
        storage,
        log: (message) => console.log(message),
      }),
    safeSeeds: async () => {
      for (const file of SAFE_SEEDERS) {
        const seeder = require(path.join(seedersDir, file)) as {
          up: (queryInterface: QueryInterface) => Promise<void>;
        };
        try {
          await seeder.up(queryInterface);
        } catch (error) {
          // например, некорректный ADMIN_EMAIL: каталог от этого не должен остаться пустым
          console.error(`Сид ${file} не выполнен:`, error instanceof Error ? error.message : error);
        }
      }
      console.log('Сиды жанров и администратора обработаны');
    },
    demo: async () => {
      if (env.DEMO_CATALOG === 'off') {
        const { artists } = await unpublishDemoCatalog(sequelize);
        console.log(`Демо-каталог выключен (DEMO_CATALOG=off): снято с публикации артистов ${artists}`);
        return;
      }
      console.log(`Демо-каталог: драйвер хранилища ${storage.driver}`);
      const started = Date.now();
      const report = await seedDemoCatalog({
        sequelize,
        storage,
        allowProduction: true,
        log: (message) => console.log(message),
      });
      console.log(
        `Демо-каталог готов за ${Math.round((Date.now() - started) / 1000)} с: треков ${report.tracks}, ` +
          `аудио создано ${report.audioGenerated}, пропущено ${report.audioSkipped}`,
      );
    },
  });
}

const mode = process.argv[2];
try {
  if (mode === 'migrate') await migrate();
  else if (mode === 'seed') await seed();
  else throw new Error('Использование: bootstrap.js migrate | seed');
  if (env.NODE_ENV === 'production') console.log('bootstrap: готово');
} catch (error) {
  console.error('bootstrap не выполнен:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
