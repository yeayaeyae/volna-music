import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDemoCatalog } from '../src/media/demo/catalog-data.js';
import { seedDemoCatalog } from '../src/media/demo/seed.js';
import { sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { useTempStorage, type TempStorage } from './setup/media-helpers.js';

const requireCjs = createRequire(import.meta.url);

interface Seeder {
  up: (queryInterface: unknown) => Promise<void>;
}

async function withProduction<T>(fn: () => Promise<T>): Promise<T> {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    return await fn();
  } finally {
    process.env.NODE_ENV = previous;
  }
}

let temp: TempStorage;

beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
});
afterEach(async () => {
  await temp.cleanup();
});
afterAll(async () => {
  await sequelize.close();
});

describe('публичный запуск: защита сидов по NODE_ENV', () => {
  it('сиды пользователей с известным паролем и демо-каталога не запускаются в production', async () => {
    for (const file of ['20261023000002-dev-users.cjs', '20261027000001-demo-catalog.cjs']) {
      const seeder = requireCjs(`../seeders/${file}`) as Seeder;
      // queryInterface не понадобится: защита срабатывает до любых запросов
      await withProduction(async () => {
        await expect(seeder.up({})).rejects.toThrow(/production/);
      });
    }
  });

  it('демо-каталог в production создаётся только с явным allowProduction', async () => {
    await sequelize.query(
      `INSERT INTO genres (name, slug, created_at, updated_at)
       SELECT initcap(s), s, now(), now() FROM unnest(ARRAY['electronic','ambient','rock','hip-hop','pop','indie','jazz']) AS s`,
    );
    const first = buildDemoCatalog()[0]!;
    const small = [
      {
        ...first,
        albums: first.albums.slice(0, 1).map((a) => ({ ...a, tracks: a.tracks.slice(0, 1) })),
      },
    ];
    const run = (allowProduction?: boolean) =>
      seedDemoCatalog({ sequelize, storage: temp.storage, catalog: small, allowProduction });

    await withProduction(async () => {
      await expect(run()).rejects.toThrow(/production/);
      const report = await run(true);
      expect(report.tracks).toBe(1);
    });
    const [users] = await sequelize.query('SELECT count(*)::int AS n FROM users');
    expect(users).toEqual([{ n: 0 }]);
  }, 60_000);
});
