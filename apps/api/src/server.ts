import { createApp } from './app.js';
import { env } from './config/env.js';
import { sequelize } from './db/sequelize.js';
import { runCatalogBackfill } from './integrations/jamendo-enrich.js';
import { importDeezerPopularIfNeeded } from './integrations/deezer-popular.js';
import { importAudiusPopularIfNeeded } from './integrations/audius-popular.js';
import { JamendoClient } from './integrations/jamendo.js';
import { getStorage } from './media/storage.js';

const server = createApp().listen(env.PORT, () => {
  console.log(`API запущен: http://localhost:${env.PORT}/api/health`);
  // догон фото артистов и превью обложек Jamendo: в фоне, запросы сайта не ждут
  if (env.JAMENDO_CLIENT_ID && env.JAMENDO_BACKFILL) {
    void runCatalogBackfill({
      client: new JamendoClient({
        clientId: env.JAMENDO_CLIENT_ID,
        minIntervalMs: env.JAMENDO_MIN_INTERVAL_MS,
      }),
      sequelize,
      storage: getStorage(),
      log: (message) => console.log(message),
    });
  }
});

// автоимпорт trending Audius: в фоне, картинки внешние - хранилище не растёт
if (env.AUDIUS_IMPORT) {
  server.on('listening', () => {
    void importAudiusPopularIfNeeded({ sequelize, log: (message) => console.log(message) });
  });
}

// автоимпорт чартов Deezer (превью 30 с): в фоне, обложки внешние
if (env.DEEZER_IMPORT) {
  server.on('listening', () => {
    void importDeezerPopularIfNeeded({ sequelize, log: (message) => console.log(message) });
  });
}

async function shutdown() {
  server.close();
  await sequelize.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
