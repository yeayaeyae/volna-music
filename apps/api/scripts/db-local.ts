// Локальный PostgreSQL без Docker (embedded-postgres) для ручной разработки.
// Запуск: npm run db:local -w @volna/api  (затем в другом терминале: npm run db:migrate -w @volna/api)
// Данные: apps/api/.pgdata (в .gitignore). Учётные данные: POSTGRES_* из корневого .env / .env.example.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import EmbeddedPostgres from 'embedded-postgres';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = path.resolve(apiDir, '../..');
dotenv.config({ path: path.join(rootDir, '.env'), quiet: true });
dotenv.config({ path: path.join(rootDir, '.env.example'), quiet: true });

const user = process.env.POSTGRES_USER ?? 'volna';
const password = process.env.POSTGRES_PASSWORD ?? 'volna';
const database = process.env.POSTGRES_DB ?? 'volna';
const port = Number(process.env.POSTGRES_PORT ?? 5432);
const databaseDir = path.join(apiDir, '.pgdata');

const pg = new EmbeddedPostgres({
  databaseDir,
  port,
  user,
  password,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale-provider=builtin', '--builtin-locale=C.UTF-8'],
  onLog: () => undefined,
  onError: (e) => console.error('[postgres]', e),
});

if (!existsSync(path.join(databaseDir, 'PG_VERSION'))) {
  console.log('Инициализация кластера в', databaseDir);
  await pg.initialise();
}
await pg.start();
try {
  await pg.createDatabase(database);
} catch {
  // база уже существует
}

console.log(`PostgreSQL запущен: postgres://${user}:${password}@localhost:${port}/${database}`);
console.log('Остановка: Ctrl+C');

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await pg.stop();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
setInterval(() => undefined, 1 << 30);
