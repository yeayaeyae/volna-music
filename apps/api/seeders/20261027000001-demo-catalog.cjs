'use strict';

// Демо-каталог (~12 артистов, ~16 альбомов, ~60 треков с синтезированным аудио) ТОЛЬКО для разработки.
// Основная логика написана на TypeScript (src/media/demo, запись файлов в хранилище), поэтому этот сид
// запускает scripts/seed-demo.ts через tsx. То же самое делает `npm run seed:demo -w @volna/api`.
// Идемпотентен. Хранилище - по STORAGE_DRIVER (по умолчанию local). В production не выполняется.

const { execFileSync } = require('node:child_process');
const path = require('node:path');

const SCRIPT = path.resolve(__dirname, '..', 'scripts', 'seed-demo.ts');

function runSeedScript(args) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Сид demo-catalog нельзя запускать в production');
  }
  execFileSync(process.execPath, ['--import', 'tsx', SCRIPT, ...args], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
    env: process.env,
  });
}

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up() {
    runSeedScript([]);
  },

  async down() {
    runSeedScript(['--remove']);
  },
};
