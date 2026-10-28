import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { QueryTypes, Sequelize, type QueryInterface } from 'sequelize';

const require = createRequire(import.meta.url);

/** Произвольное число: ключ advisory-блокировки, чтобы два контейнера не мигрировали одновременно. */
const LOCK_KEY = 7_364_201;

interface MigrationModule {
  up: (queryInterface: QueryInterface, sequelize: typeof Sequelize) => Promise<void>;
}

/**
 * Применяет migrations/*.cjs, которых ещё нет в sequelize_meta (та же таблица и формат, что у
 * sequelize-cli, поэтому `npm run db:migrate` и этот раннер взаимозаменяемы). Нужен в prod-образе,
 * где sequelize-cli (devDependency) отсутствует. Возвращает имена применённых миграций.
 */
export async function migrateUp(sequelize: Sequelize, migrationsDir: string): Promise<string[]> {
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.cjs'))
    .sort();
  const applied: string[] = [];

  // транзакция нужна только как держатель блокировки; журнал и миграции идут на других соединениях
  // и фиксируются сразу, поэтому сбой N-й миграции не откатывает записи о предыдущих
  await sequelize.transaction(async (transaction) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(:key)', {
      replacements: { key: LOCK_KEY },
      transaction,
      type: QueryTypes.SELECT,
    });
    await sequelize.query(
      'CREATE TABLE IF NOT EXISTS sequelize_meta (name VARCHAR(255) PRIMARY KEY)',
    );
    const done = new Set(
      (
        await sequelize.query<{ name: string }>('SELECT name FROM sequelize_meta', {
          type: QueryTypes.SELECT,
        })
      ).map((row) => row.name),
    );

    for (const file of files) {
      if (done.has(file)) continue;
      const migration = require(path.join(migrationsDir, file)) as MigrationModule;
      await migration.up(sequelize.getQueryInterface(), Sequelize);
      await sequelize.query('INSERT INTO sequelize_meta (name) VALUES (:name)', {
        replacements: { name: file },
        transaction,
      });
      applied.push(file);
    }
  });
  return applied;
}
