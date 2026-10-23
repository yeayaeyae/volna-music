import { mkdtemp, rm } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { Sequelize } from 'sequelize';
import { migrateUp } from './migrator.js';

/**
 * globalSetup для vitest. Источник тестовой БД:
 *  1. TEST_DATABASE_URL - всегда, если задана;
 *  2. DATABASE_URL - только в CI (переменная CI), чтобы случайно не прогнать TRUNCATE по dev-базе;
 *  3. иначе поднимается embedded PostgreSQL на свободном порту во временной папке (Docker не нужен).
 * Затем применяются все migrations/*.cjs и process.env.DATABASE_URL указывает на тестовую БД.
 */

const TEST_DB_NAME = 'volna_test';

let embedded: EmbeddedPostgres | undefined;
let dataDir: string | undefined;

async function isReachable(url: string): Promise<boolean> {
  const probe = new Sequelize(url, {
    dialect: 'postgres',
    logging: false,
    pool: { acquire: 3000 },
    retry: { max: 0 },
  });
  try {
    await probe.authenticate();
    return true;
  } catch {
    return false;
  } finally {
    await probe.close().catch(() => undefined);
  }
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function startEmbedded(): Promise<string> {
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'volna-pg-'));
  const port = await getFreePort();
  const user = 'postgres';
  const password = 'postgres';

  embedded = new EmbeddedPostgres({
    databaseDir: path.join(dataDir, 'data'),
    port,
    user,
    password,
    persistent: false,
    // UTF-8 + builtin C.UTF-8: корректные trigram/регистр для кириллицы независимо от локали ОС
    initdbFlags: ['--encoding=UTF8', '--locale-provider=builtin', '--builtin-locale=C.UTF-8'],
    onLog: () => undefined,
    onError: (e) => console.error('[embedded-postgres]', e),
  });
  await embedded.initialise();
  await embedded.start();
  await embedded.createDatabase(TEST_DB_NAME);
  return `postgres://${user}:${password}@127.0.0.1:${port}/${TEST_DB_NAME}`;
}

async function resolveDatabaseUrl(): Promise<string> {
  const explicit = process.env.TEST_DATABASE_URL;
  if (explicit) {
    if (!(await isReachable(explicit))) {
      throw new Error('TEST_DATABASE_URL задан, но база недоступна');
    }
    return explicit;
  }
  const fromEnv = process.env.DATABASE_URL;
  if (process.env.CI && fromEnv && (await isReachable(fromEnv))) {
    return fromEnv;
  }
  return startEmbedded();
}

export async function setup(): Promise<void> {
  const url = await resolveDatabaseUrl();
  try {
    await migrateUp(url);
  } catch (error) {
    await teardown();
    throw error;
  }
  process.env.DATABASE_URL = url;
  process.env.NODE_ENV = 'test';
}

export async function teardown(): Promise<void> {
  if (embedded) {
    await embedded.stop().catch(() => undefined);
    embedded = undefined;
  }
  if (dataDir) {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
      () => undefined,
    );
    dataDir = undefined;
  }
}
