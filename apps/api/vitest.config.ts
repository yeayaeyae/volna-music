import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // дешёвый bcrypt и пустые ключи Яндекса, чтобы тесты не зависели от локального .env
    env: {
      BCRYPT_COST: '4',
      NODE_ENV: 'test',
      YANDEX_CLIENT_ID: '',
      YANDEX_CLIENT_SECRET: '',
      // медиа-файлы тестов не должны попадать в apps/api/.media
      STORAGE_DRIVER: 'local',
      MEDIA_LOCAL_DIR: path.join(os.tmpdir(), 'volna-test-media'),
      JAMENDO_CLIENT_ID: '',
    },
    include: ['tests/**/*.test.ts'],
    // поднимает/находит PostgreSQL и применяет миграции; выставляет DATABASE_URL
    globalSetup: ['./tests/setup/db.ts'],
    // тесты БД делят одну базу и чистят её через TRUNCATE
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 120_000,
  },
});
