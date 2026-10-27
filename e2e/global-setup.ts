import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

// Поднимает всё окружение для e2e и возвращает функцию остановки (Playwright вызовет её в конце).
//   PostgreSQL (embedded, временная папка, порт 55432) -> миграции -> API (4000) -> web/Vite (5173)

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PG_PORT = 55432;
const API_PORT = 4000;
const WEB_PORT = 5173;
const DB_URL = `postgres://volna:volna@localhost:${PG_PORT}/volna`;
const RUN_DIR = path.join(ROOT, 'e2e', '.run');

function portBusy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function waitFor(url: string, timeoutMs: number, name: string): Promise<void> {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      // /api/health отвечает 503, пока нет MinIO: для e2e важно, что API жив
      if (res.status < 500 || res.status === 503) return;
      lastError = `HTTP ${res.status}`;
    } catch (e) {
      lastError = String(e);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${name} не запустился за ${timeoutMs} мс (${url}): ${lastError}`);
}

/** Останавливает процесс вместе с потомками (на Windows - taskkill /T). */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    /* уже завершён */
  }
}

/**
 * Корректная остановка PostgreSQL через pg_ctl. Запасной pg.stop() делает taskkill /T, после которого
 * на Windows остаются дочерние процессы, удерживающие порт 55432.
 */
async function stopPostgres(pg: EmbeddedPostgres, dataDir: string): Promise<void> {
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const bin = path.join(
    ROOT,
    'node_modules',
    '@embedded-postgres',
    `${platform}-${process.arch}`,
    'native',
    'bin',
    process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl',
  );
  try {
    execFileSync(bin, ['stop', '-D', dataDir, '-m', 'fast', '-w', '-t', '30'], { stdio: 'ignore' });
  } catch {
    await pg.stop().catch(() => undefined);
  }
}

function start(
  name: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  children: ChildProcess[],
): ChildProcess {
  const log = createWriteStream(path.join(RUN_DIR, `${name}.log`));
  const child = spawn(process.execPath, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child.stdout?.pipe(log);
  child.stderr?.pipe(log);
  children.push(child);
  return child;
}

/**
 * Демо-каталог (`npm run seed:demo -w @volna/api`): вымышленные артисты, альбомы и треки с синтезированным
 * аудио, без сети и ключей. Файлы кладутся в apps/api/.media (в .gitignore) и переиспользуются между
 * запусками: первая генерация аудио занимает пару минут, дальше сид быстрый. Если скрипта нет
 * (старый API) — каталог не создаётся, тесты каталога сами это обнаружат.
 */
function seedDemoCatalog(tsx: string, sequelizeCli: string): void {
  const apiDir = path.join(ROOT, 'apps', 'api');
  const pkg = JSON.parse(readFileSync(path.join(apiDir, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  if (!pkg.scripts?.['seed:demo'] || !existsSync(path.join(apiDir, 'scripts', 'seed-demo.ts')))
    return;
  const log = createWriteStream(path.join(RUN_DIR, 'seed-demo.log'));
  try {
    // демо-каталог ссылается на жанры: сначала справочник жанров (остальные сиды e2e не нужны)
    execFileSync(
      process.execPath,
      [sequelizeCli, 'db:seed', '--seed', '20261023000001-genres.cjs'],
      {
        cwd: apiDir,
        env: { ...process.env, DATABASE_URL: DB_URL, NODE_ENV: 'development' },
        stdio: 'ignore',
      },
    );
    const out = execFileSync(process.execPath, [tsx, 'scripts/seed-demo.ts'], {
      cwd: apiDir,
      env: {
        ...process.env,
        DATABASE_URL: DB_URL,
        NODE_ENV: 'development',
        STORAGE_DRIVER: 'local',
      },
      timeout: 10 * 60_000,
    });
    log.write(out);
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer; message: string };
    log.write(String(err.stdout ?? '') + String(err.stderr ?? '') + err.message);
    throw new Error(`Сид демо-каталога не выполнен (см. e2e/.run/seed-demo.log): ${err.message}`, {
      cause: e,
    });
  } finally {
    log.end();
  }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  for (const port of [PG_PORT, API_PORT, WEB_PORT]) {
    if (await portBusy(port)) {
      throw new Error(
        `Порт ${port} занят. Остановите процесс (dev-серверы, прошлый запуск e2e) и повторите.`,
      );
    }
  }
  mkdirSync(RUN_DIR, { recursive: true });

  const children: ChildProcess[] = [];
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'volna-e2e-pg-'));
  const pg = new EmbeddedPostgres({
    databaseDir: path.join(dataDir, 'data'),
    port: PG_PORT,
    user: 'volna',
    password: 'volna',
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale-provider=builtin', '--builtin-locale=C.UTF-8'],
    onLog: () => undefined,
    onError: () => undefined,
  });

  let pgStarted = false;
  let stopped = false;
  const teardown = async () => {
    if (stopped) return;
    stopped = true;
    for (const child of children) killTree(child);
    if (pgStarted) await stopPostgres(pg, path.join(dataDir, 'data'));
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  // на Ctrl+C Playwright может не успеть вызвать teardown
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      void teardown().finally(() => process.exit(1));
    });
  }

  try {
    await pg.initialise();
    await pg.start();
    pgStarted = true;
    await pg.createDatabase('volna');

    // миграции - через sequelize-cli, как на проде
    const cli = path.join(ROOT, 'node_modules', 'sequelize-cli', 'lib', 'sequelize');
    execFileSync(process.execPath, [cli, 'db:migrate'], {
      cwd: path.join(ROOT, 'apps', 'api'),
      env: { ...process.env, DATABASE_URL: DB_URL },
      stdio: 'ignore',
    });

    const tsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    seedDemoCatalog(tsx, cli);
    start(
      'api',
      [tsx, 'src/server.ts'],
      path.join(ROOT, 'apps', 'api'),
      {
        NODE_ENV: 'development',
        STORAGE_DRIVER: 'local',
        PORT: String(API_PORT),
        DATABASE_URL: DB_URL,
        WEB_ORIGIN: `http://localhost:${WEB_PORT}`,
        BCRYPT_COST: '4',
        // за прокси (Vite) ключ лимита берётся из X-Forwarded-For: у каждого теста свой "IP"
        TRUST_PROXY: '1',
        RATE_LIMIT_AUTH_MAX: '10',
        RATE_LIMIT_REFRESH_MAX: '30',
        RATE_LIMIT_WINDOW_MS: '60000',
        // вход через Яндекс без ключей (сценарий "пока недоступен")
        YANDEX_CLIENT_ID: '',
        YANDEX_CLIENT_SECRET: '',
      },
      children,
    );
    await waitFor(`http://localhost:${API_PORT}/api/health`, 60_000, 'API');

    const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    start(
      'web',
      [vite, '--port', String(WEB_PORT), '--strictPort'],
      path.join(ROOT, 'apps', 'web'),
      {},
      children,
    );
    await waitFor(`http://localhost:${WEB_PORT}/`, 60_000, 'web');
    // через прокси Vite API тоже отвечает
    await waitFor(`http://localhost:${WEB_PORT}/api/health`, 30_000, 'прокси web -> API');
  } catch (e) {
    await teardown();
    throw e;
  }

  return teardown;
}
