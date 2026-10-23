import type { Sequelize } from 'sequelize';

/**
 * Очищает все таблицы схемы public, кроме журнала миграций:
 * TRUNCATE ... RESTART IDENTITY CASCADE. Вызывать в beforeEach/afterEach.
 */
export async function truncateAll(sequelize: Sequelize): Promise<void> {
  const [rows] = await sequelize.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'sequelize_meta'`,
  );
  const tables = (rows as { tablename: string }[]).map((r) => `"${r.tablename}"`);
  if (tables.length === 0) return;
  await sequelize.query(`TRUNCATE TABLE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
}
