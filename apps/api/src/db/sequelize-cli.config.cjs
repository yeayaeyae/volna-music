// Конфиг для sequelize-cli (миграции и сиды). Берёт DATABASE_URL из корневого .env.
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../../.env') });

/** Копия databaseConfig из src/db/ssl.ts (тест сверяет обе): SSL по sslmode в DATABASE_URL. */
function databaseConfig(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    return { url: databaseUrl, dialectOptions: undefined };
  }
  const sslmode = url.searchParams.get('sslmode');
  const ssl = ['require', 'no-verify', 'verify-ca', 'verify-full'].includes(sslmode);
  if (!ssl) return { url: databaseUrl, dialectOptions: undefined };
  const verify = sslmode === 'verify-ca' || sslmode === 'verify-full';
  for (const name of ['sslmode', 'uselibpqcompat', 'channel_binding'])
    url.searchParams.delete(name);
  return {
    url: url.toString(),
    dialectOptions: { ssl: { require: true, rejectUnauthorized: verify } },
  };
}

const db = databaseConfig(process.env.DATABASE_URL ?? '');

const common = {
  url: process.env.DATABASE_URL ? db.url : undefined,
  dialect: 'postgres',
  dialectOptions: db.dialectOptions,
  migrationStorageTableName: 'sequelize_meta',
};

module.exports = {
  development: common,
  test: common,
  production: common,
};
