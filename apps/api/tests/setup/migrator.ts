import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sequelize } from 'sequelize';
import { SequelizeStorage, Umzug } from 'umzug';

const require = createRequire(import.meta.url);
export const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../migrations',
);

/**
 * Umzug поверх тех же файлов migrations/*.cjs, что исполняет sequelize-cli.
 * Журнал - та же таблица sequelize_meta (колонка name), поэтому базы совместимы с `npm run db:migrate`.
 */
export function createMigrator(sequelize: Sequelize) {
  return new Umzug({
    migrations: {
      glob: ['*.cjs', { cwd: migrationsDir }],
      resolve: ({ name, context }) => {
        const migration = require(path.join(migrationsDir, name)) as {
          up: (qi: typeof context, sq: typeof Sequelize) => Promise<void>;
          down: (qi: typeof context, sq: typeof Sequelize) => Promise<void>;
        };
        return {
          name,
          up: async () => migration.up(context, Sequelize),
          down: async () => migration.down(context, Sequelize),
        };
      },
    },
    context: sequelize.getQueryInterface(),
    storage: new SequelizeStorage({ sequelize, tableName: 'sequelize_meta' }),
    logger: undefined,
  });
}

export async function migrateUp(databaseUrl: string): Promise<string[]> {
  const sequelize = new Sequelize(databaseUrl, { dialect: 'postgres', logging: false });
  try {
    const applied = await createMigrator(sequelize).up();
    return applied.map((m) => m.name);
  } finally {
    await sequelize.close();
  }
}

export async function migrateDown(databaseUrl: string): Promise<string[]> {
  const sequelize = new Sequelize(databaseUrl, { dialect: 'postgres', logging: false });
  try {
    const reverted = await createMigrator(sequelize).down({ to: 0 });
    return reverted.map((m) => m.name);
  } finally {
    await sequelize.close();
  }
}
