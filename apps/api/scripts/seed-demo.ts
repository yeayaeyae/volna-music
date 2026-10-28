// Демо-каталог без ключей и сети: вымышленные артисты, альбомы и треки с синтезированным аудио.
//   npm run seed:demo -w @volna/api                 - создать/обновить
//   npm run seed:demo -w @volna/api -- --regenerate - пересоздать и аудиофайлы
//   npm run seed:demo -w @volna/api -- --remove     - удалить демо-данные и файлы
// Хранилище выбирается STORAGE_DRIVER (по умолчанию local: apps/api/.media). В production не запускается.
import { parseArgs } from 'node:util';
import { sequelize } from '../src/db/sequelize.js';
import { removeDemoCatalog, seedDemoCatalog } from '../src/media/demo/seed.js';
import { getStorage } from '../src/media/storage.js';

const { values } = parseArgs({
  options: {
    remove: { type: 'boolean', default: false },
    regenerate: { type: 'boolean', default: false },
  },
});

async function main(): Promise<void> {
  const storage = getStorage();
  console.log(`Драйвер хранилища: ${storage.driver}`);
  if (values.remove) {
    const result = await removeDemoCatalog({ sequelize, storage });
    console.log(`Демо-данные удалены (треков: ${result.tracks})`);
    return;
  }
  const started = Date.now();
  const report = await seedDemoCatalog({
    sequelize,
    storage,
    regenerate: values.regenerate,
    log: (message) => console.log(message),
  });
  console.log(
    `Готово за ${Math.round((Date.now() - started) / 1000)} с: артистов ${report.artists}, альбомов ${report.albums}, ` +
      `треков ${report.tracks}, текстов ${report.lyrics}; аудио создано ${report.audioGenerated}, пропущено ${report.audioSkipped}; обложек ${report.coversWritten}`,
  );
}

try {
  await main();
} catch (error) {
  console.error('Сид демо-каталога не выполнен:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}
