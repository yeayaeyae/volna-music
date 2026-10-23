import { createApp } from './app.js';
import { env } from './config/env.js';
import { sequelize } from './db/sequelize.js';

const server = createApp().listen(env.PORT, () => {
  console.log(`API запущен: http://localhost:${env.PORT}/api/health`);
});

async function shutdown() {
  server.close();
  await sequelize.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
