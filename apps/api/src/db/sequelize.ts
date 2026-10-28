import { Sequelize } from 'sequelize';
import { env } from '../config/env.js';
import { databaseConfig } from './ssl.js';

const db = databaseConfig(env.DATABASE_URL);

export const sequelize = new Sequelize(db.url, {
  dialect: 'postgres',
  logging: false,
  // sslmode=require в DATABASE_URL (Neon и др.) включает SSL
  dialectOptions: db.dialectOptions,
  define: { underscored: true },
});

export async function checkDb(): Promise<boolean> {
  try {
    await sequelize.authenticate();
    return true;
  } catch {
    return false;
  }
}
