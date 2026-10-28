import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import { sequelize } from '../src/db/sequelize.js';
import { migrateUp } from '../src/db/migrate.js';

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

describe('migrateUp (раннер для prod-образа без sequelize-cli)', () => {
  it('на уже мигрированной базе ничего не применяет и журнал совпадает с файлами', async () => {
    expect(await migrateUp(sequelize, migrationsDir)).toEqual([]);
    const rows = await sequelize.query<{ name: string }>(
      'SELECT name FROM sequelize_meta ORDER BY name',
      { type: QueryTypes.SELECT },
    );
    expect(rows.map((r) => r.name)).toEqual(
      readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.cjs'))
        .sort(),
    );
  });
});
