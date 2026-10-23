// Конфиг для sequelize-cli (миграции и сиды). Берёт DATABASE_URL из корневого .env.
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../../.env') });

const common = {
  url: process.env.DATABASE_URL,
  dialect: 'postgres',
  migrationStorageTableName: 'sequelize_meta',
};

module.exports = {
  development: common,
  test: common,
  production: common,
};
