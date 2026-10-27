#!/usr/bin/env node
// Локальный запуск Volna одной командой, без Docker и без Яндекс ID.
//   npm run local            - dev-режим (tsx watch + Vite)
//   npm run local:prod       - сборка + API из dist + vite preview
//   npm run local -- --help  - все флаги
//
// Оркестрация: embedded PostgreSQL (apps/api/.pgdata) -> миграции -> сиды -> API -> web.
// Подробности: docs/LOCAL_RUN.md
/* global process, console, fetch, setTimeout, AbortSignal, URL */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_DIR = path.join(ROOT, 'apps', 'api');
const WEB_DIR = path.join(ROOT, 'apps', 'web');
const PG_DATA = path.join(API_DIR, '.pgdata');
const ENV_FILE = path.join(ROOT, '.env');
const ENV_EXAMPLE = path.join(ROOT, '.env.example');
const VITE_CONFIG = path.join(ROOT, 'scripts', 'vite.local.config.mjs');
const DEFAULT_PG_PORT = 55432;
const SEED_ACCOUNTS = ['admin', 'moderator', 'artist', 'listener'];

// ---------- вывод ----------

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code) => (text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : String(text));
const c = {
  bold: paint('1'),
  dim: paint('2'),
  red: paint('31'),
  green: paint('32'),
  yellow: paint('33'),
  blue: paint('34'),
  magenta: paint('35'),
  cyan: paint('36'),
};
const log = (msg = '') => console.log(msg);
const step = (msg) => log(`${c.cyan('>')} ${msg}`);
const ok = (msg) => log(`${c.green('✓')} ${msg}`);
const warn = (msg) => log(`${c.yellow('!')} ${msg}`);

class UserError extends Error {}

// ---------- аргументы ----------

const HELP = `Использование: npm run local -- [флаги]   (или npm run local:prod -- [флаги])

  --port <n>      порт сайта (по умолчанию 5173)
  --api-port <n>  порт API (по умолчанию 4000)
  --pg-port <n>   порт встроенного PostgreSQL (по умолчанию 55432; если занят - берётся свободный)
  --reset         удалить локальную БД (apps/api/.pgdata) и загруженные файлы (.media) и начать с нуля
  --yes, -y       не спрашивать подтверждение для --reset
  --prod          сборка и запуск production-сборки (то же, что npm run local:prod)
  --help, -h      эта справка

Остановка: Ctrl+C (либо введите q и Enter).`;

function parseArgs(argv) {
  const args = {
    port: 5173,
    apiPort: 4000,
    pgPort: undefined,
    reset: false,
    yes: false,
    prod: false,
  };
  const num = (flag, value) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      throw new UserError(
        `Флаг ${flag} ожидает номер порта (1-65535), получено: ${value ?? '(пусто)'}`,
      );
    }
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] =
      a.startsWith('--') && a.includes('=') ? a.split(/=(.*)/s) : [a, undefined];
    const value = () => inline ?? argv[++i];
    switch (flag) {
      case '--port':
        args.port = num(flag, value());
        break;
      case '--api-port':
        args.apiPort = num(flag, value());
        break;
      case '--pg-port':
        args.pgPort = num(flag, value());
        break;
      case '--reset':
        args.reset = true;
        break;
      case '--yes':
      case '-y':
        args.yes = true;
        break;
      case '--prod':
        args.prod = true;
        break;
      case '--help':
      case '-h':
        log(HELP);
        process.exit(0);
        break;
      default:
        throw new UserError(`Неизвестный флаг: ${a}\n\n${HELP}`);
    }
  }
  if (args.port === args.apiPort) throw new UserError('Порты сайта и API должны различаться');
  return args;
}

// ---------- .env ----------

function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if (/^(['"]).*\1$/.test(v)) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

/** Меняет значение ключа в тексте .env (комментарии сохраняются) или добавляет ключ в конец. */
function setEnvKey(text, key, value, comment) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(text)) return text.replace(re, () => `${key}=${value}`);
  const sep = text.endsWith('\n') ? '' : '\n';
  return `${text}${sep}${comment ? `\n# ${comment}\n` : ''}${key}=${value}\n`;
}

function readEnvFile() {
  return existsSync(ENV_FILE) ? parseEnv(readFileSync(ENV_FILE, 'utf8')) : {};
}

const buildDatabaseUrl = (e, port) =>
  `postgres://${encodeURIComponent(e.POSTGRES_USER)}:${encodeURIComponent(e.POSTGRES_PASSWORD)}@localhost:${port}/${encodeURIComponent(e.POSTGRES_DB)}`;

// ---------- порты ----------

function listenFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, () => srv.close(() => resolve(true)));
  });
}

function connectable(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

async function portIsFree(port) {
  return (await listenFree(port)) && !(await connectable(port));
}

async function findFreePort(from) {
  for (let p = from; p < from + 200; p++) if (await portIsFree(p)) return p;
  throw new UserError(`Не нашёл свободный порт в диапазоне ${from}-${from + 199}`);
}

// ---------- PostgreSQL ----------

const pgBinDir = () =>
  path.join(
    ROOT,
    'node_modules',
    '@embedded-postgres',
    `${process.platform === 'win32' ? 'windows' : process.platform}-${process.arch}`,
    'native',
    'bin',
  );
const pgCtl = () => path.join(pgBinDir(), process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl');

/** Если кластер уже запущен (прошлый запуск завершён аварийно) - возвращает его порт. */
function runningClusterPort() {
  if (!existsSync(path.join(PG_DATA, 'postmaster.pid'))) return undefined;
  try {
    execFileSync(pgCtl(), ['status', '-D', PG_DATA], { stdio: 'ignore' });
  } catch {
    return undefined; // не запущен: устаревший pid-файл, PostgreSQL сам его уберёт
  }
  const lines = readFileSync(path.join(PG_DATA, 'postmaster.pid'), 'utf8').split(/\r?\n/);
  const port = Number(lines[3]);
  return Number.isInteger(port) ? port : undefined;
}

/**
 * Корректная остановка через pg_ctl. EmbeddedPostgres.stop() на Windows делает taskkill /T, после
 * которого остаются дочерние процессы, удерживающие порт.
 */
function stopPostgres(pg) {
  try {
    execFileSync(pgCtl(), ['stop', '-D', PG_DATA, '-m', 'fast', '-w', '-t', '30'], {
      stdio: 'ignore',
    });
    return true;
  } catch {
    return pg
      ? pg.stop().then(
          () => true,
          () => false,
        )
      : false;
  }
}

// ---------- дочерние процессы ----------

const running = new Set(); // { name, child, tail }
let shuttingDown = false;

function killTree(child) {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-child.pid, 'SIGTERM');
    }
  } catch {
    /* уже завершён */
  }
}

function pipeLines(stream, onLine) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      onLine(buf.slice(0, i).replace(/\r$/, ''));
      buf = buf.slice(i + 1);
    }
  });
  stream.on('end', () => {
    if (buf) onLine(buf);
  });
}

/** Запускает node-скрипт. echo=true - строки сразу в консоль с префиксом; всегда копит хвост вывода. */
function spawnNode(name, color, args, { cwd, env, echo }) {
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  const entry = { name, child, tail: [] };
  const prefix = color(`[${name}]`);
  const onLine = (line) => {
    entry.tail.push(line);
    if (entry.tail.length > 25) entry.tail.shift();
    if (echo && line.trim() !== '') log(`${prefix} ${line}`);
  };
  pipeLines(child.stdout, onLine);
  pipeLines(child.stderr, onLine);
  running.add(entry);
  entry.exited = new Promise((resolve) => {
    child.once('error', (err) => {
      entry.tail.push(String(err));
      resolve({ code: 1, signal: null });
    });
    child.once('exit', (code, signal) => {
      running.delete(entry);
      resolve({ code, signal });
    });
  });
  return entry;
}

/** Шаг подготовки (миграции, сиды, сборка): вывод скрыт, при ошибке показывается хвост. */
async function runStep(title, nodeArgs, { cwd, env }) {
  const entry = spawnNode(title, c.dim, nodeArgs, { cwd, env, echo: false });
  const { code } = await entry.exited;
  if (shuttingDown) throw new UserError('Прервано');
  if (code !== 0) {
    throw new UserError(
      `Шаг «${title}» завершился с кодом ${code}.\n${entry.tail
        .slice(-15)
        .map((l) => `  ${l}`)
        .join('\n')}`,
    );
  }
  return entry.tail;
}

/** npm-команда: через npm_execpath (запуск из npm) либо через npm в shell. */
function npmArgs(args) {
  const execPath = process.env.npm_execpath;
  if (execPath && /\.c?js$/.test(execPath)) return [execPath, ...args];
  return undefined;
}

function runNpm(title, args, opts) {
  const viaNode = npmArgs(args);
  if (viaNode) return runStep(title, viaNode, opts);
  // запасной путь: найти npm-cli.js рядом с node
  const candidates = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(
      path.dirname(process.execPath),
      '..',
      'lib',
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    ),
  ];
  const cli = candidates.find((p) => existsSync(p));
  if (!cli) throw new UserError('Не нашёл npm. Запускайте через `npm run local`.');
  return runStep(title, [cli, ...args], opts);
}

async function waitForHttp(url, timeoutMs, name, entry) {
  const started = Date.now();
  let last = '';
  while (Date.now() - started < timeoutMs) {
    if (shuttingDown) throw new UserError('Прервано');
    if (entry && entry.child.exitCode !== null) {
      throw new UserError(
        `${name} завершился при старте:\n${entry.tail
          .slice(-15)
          .map((l) => `  ${l}`)
          .join('\n')}`,
      );
    }
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'manual' });
      if (res.status < 500 || res.status === 503) return res;
      last = `HTTP ${res.status}`;
    } catch (e) {
      last = String(e.cause?.code ?? e.message ?? e);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new UserError(`${name} не ответил за ${Math.round(timeoutMs / 1000)} с (${url}): ${last}`);
}

// ---------- основной сценарий ----------

async function confirm(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((resolve) => rl.question(question, resolve));
  rl.close();
  return /^(y|yes|д|да)$/i.test(answer.trim());
}

function ensureEnv(args) {
  if (existsSync(ENV_FILE)) {
    let text = readFileSync(ENV_FILE, 'utf8');
    const e = parseEnv(text);
    // не перезаписываем .env, но досоздаём ключ, без которого не запустятся сиды
    if (!e.SEED_USER_PASSWORD) {
      text = setEnvKey(
        text,
        'SEED_USER_PASSWORD',
        randomBytes(9).toString('base64url'),
        'Добавлено npm run local',
      );
      writeFileSync(ENV_FILE, text);
      warn('В .env не было SEED_USER_PASSWORD - сгенерировал и добавил.');
    }
    return { created: false };
  }
  if (!existsSync(ENV_EXAMPLE))
    throw new UserError('Нет ни .env, ни .env.example - нечего копировать.');
  let text = readFileSync(ENV_EXAMPLE, 'utf8');
  const base = parseEnv(text);
  const pgPort = args.pgPort ?? DEFAULT_PG_PORT;
  const values = {
    NODE_ENV: 'development',
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    SEED_USER_PASSWORD: randomBytes(9).toString('base64url'),
    BCRYPT_COST: '10',
    YANDEX_CLIENT_ID: '',
    YANDEX_CLIENT_SECRET: '',
  };
  for (const [k, v] of Object.entries(values)) text = setEnvKey(text, k, v);
  text = setEnvKey(
    text,
    'DATABASE_URL',
    buildDatabaseUrl(
      {
        POSTGRES_USER: base.POSTGRES_USER ?? 'volna',
        POSTGRES_PASSWORD: base.POSTGRES_PASSWORD ?? 'volna',
        POSTGRES_DB: base.POSTGRES_DB ?? 'volna',
      },
      pgPort,
    ),
  );
  text = setEnvKey(
    text,
    'POSTGRES_PORT',
    String(pgPort),
    'Порт встроенного PostgreSQL (npm run local, db:local)',
  );
  text = setEnvKey(
    text,
    'STORAGE_DRIVER',
    'local',
    'Хранилище аудио: local - файлы на диске, без MinIO (npm run local)',
  );
  const header = [
    '# Создан автоматически командой `npm run local` из .env.example.',
    '# Случайные секреты и пароль тестовых аккаунтов (SEED_USER_PASSWORD) годятся только для локальной работы.',
    '# Файл в git не попадает. Удалите его, чтобы пересоздать.',
    '',
    '',
  ].join('\n');
  writeFileSync(ENV_FILE, header + text);
  return { created: true };
}

async function resolveReset(args, env) {
  const mediaDir = env.MEDIA_LOCAL_DIR
    ? path.resolve(ROOT, env.MEDIA_LOCAL_DIR)
    : path.join(API_DIR, '.media');
  const targets = [PG_DATA, mediaDir].filter((p) => {
    const rel = path.relative(ROOT, p);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel); // удаляем только внутри репозитория
  });
  const existing = targets.filter((p) => existsSync(p));
  log(
    `Будут удалены: ${existing.length ? existing.map((p) => path.relative(ROOT, p)).join(', ') : '(нечего удалять)'}`,
  );
  if (existing.length === 0) return;
  if (!args.yes) {
    if (!process.stdin.isTTY) throw new UserError('Для --reset без терминала добавьте --yes.');
    if (!(await confirm('Удалить локальную БД и загруженные файлы? [y/N] ')))
      throw new UserError('Отменено.');
  }
  // если прошлый запуск остался висеть - сначала остановим его кластер
  if (runningClusterPort() !== undefined) await stopPostgres(undefined);
  for (const p of existing)
    rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  ok('Локальные данные удалены');
}

function seedPlan() {
  const apiPkg = JSON.parse(readFileSync(path.join(API_DIR, 'package.json'), 'utf8'));
  const files = existsSync(path.join(API_DIR, 'seeders'))
    ? readdirSync(path.join(API_DIR, 'seeders')).sort()
    : [];
  const demoFiles = files.filter((f) => /demo-catalog/.test(f));
  return {
    hasDemoScript: Boolean(apiPkg.scripts?.['seed:demo']),
    demoFiles,
    baseSeeds: files.filter((f) => /\.c?js$/.test(f) && !/demo-catalog/.test(f)),
  };
}

function printBanner({ args, webUrl, password, prod }) {
  const line = '─'.repeat(64);
  log('');
  log(c.bold(c.green(line)));
  log(c.bold(c.green(`  Volna запущена${prod ? ' (production-сборка)' : ''}`)));
  log(c.bold(c.green(line)));
  log(`  Сайт:     ${c.bold(c.cyan(webUrl))}`);
  log(
    `  API:      http://localhost:${args.apiPort}/api/health ${c.dim('(напрямую; сайт ходит через прокси)')}`,
  );
  log('');
  log('  Тестовые аккаунты (вход по email и паролю, без Яндекса):');
  for (const u of SEED_ACCOUNTS) log(`    ${`${u}@volna.local`.padEnd(24)} роль: ${u}`);
  log(`  Пароль у всех: ${c.bold(password)}   ${c.dim('(SEED_USER_PASSWORD в .env)')}`);
  log('');
  log(
    `  Остановка: ${c.bold('Ctrl+C')} (или введите q и Enter). Данные сохранятся в apps/api/.pgdata.`,
  );
  log(`  Начать с нуля: npm run local -- --reset`);
  log(c.bold(c.green(line)));
  log('');
}

async function main() {
  const args = parseArgs(process.argv.slice(2).filter((a) => a !== '--'));
  if (Number(process.versions.node.split('.')[0]) < 22) {
    throw new UserError(`Нужен Node.js 22+, сейчас ${process.version}`);
  }
  if (!existsSync(path.join(ROOT, 'node_modules', 'embedded-postgres'))) {
    throw new UserError('Зависимости не установлены. Выполните `npm ci` в корне репозитория.');
  }
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const prod = args.prod;
  const inCodespaces = process.env.CODESPACES === 'true' && Boolean(process.env.CODESPACE_NAME);

  step(`Подготовка окружения${prod ? ' (production-сборка)' : ''}`);
  const { created } = ensureEnv(args);
  if (created) ok('Создан .env из .env.example (случайные секреты, STORAGE_DRIVER=local)');
  else ok('Использую существующий .env');
  const fileEnv = readEnvFile();
  const base = { ...fileEnv, ...process.env };
  const pgUser = base.POSTGRES_USER ?? 'volna';
  const pgPassword = base.POSTGRES_PASSWORD ?? 'volna';
  const pgDb = base.POSTGRES_DB ?? 'volna';

  if (args.reset) await resolveReset(args, base);

  // --- порты ---
  for (const [port, flag, what] of [
    [args.port, '--port', 'сайта'],
    [args.apiPort, '--api-port', 'API'],
  ]) {
    if (!(await portIsFree(port))) {
      throw new UserError(
        `Порт ${port} (${what}) занят. Остановите процесс, который его держит (возможно, прошлый запуск или npm run dev), либо укажите другой: ${flag} <порт>.`,
      );
    }
  }

  // --- PostgreSQL ---
  step('PostgreSQL (встроенный, без Docker)');
  let pgPort = runningClusterPort();
  const adopted = pgPort !== undefined;
  if (adopted) {
    warn(`Нашёл уже запущенный кластер из прошлого запуска (порт ${pgPort}) - использую его.`);
  } else {
    const fromUrl = (() => {
      try {
        const u = new URL(base.DATABASE_URL ?? '');
        const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(u.hostname);
        return local && Number(u.port) && Number(u.port) !== 5432 ? Number(u.port) : undefined;
      } catch {
        return undefined;
      }
    })();
    const wanted = args.pgPort ?? (Number(base.POSTGRES_PORT) || fromUrl || DEFAULT_PG_PORT);
    if (await portIsFree(wanted)) {
      pgPort = wanted;
    } else if (args.pgPort) {
      throw new UserError(`Порт PostgreSQL ${wanted} занят. Укажите другой: --pg-port <порт>.`);
    } else {
      pgPort = await findFreePort(wanted + 1);
      warn(`Порт ${wanted} занят - использую свободный ${pgPort} (в .env DATABASE_URL не меняю).`);
    }
  }

  const pg = new EmbeddedPostgres({
    databaseDir: PG_DATA,
    port: pgPort,
    user: pgUser,
    password: pgPassword,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale-provider=builtin', '--builtin-locale=C.UTF-8'],
    onLog: () => undefined,
    onError: () => undefined,
  });
  state.pg = pg;
  if (!adopted) {
    if (!existsSync(path.join(PG_DATA, 'PG_VERSION'))) {
      mkdirSync(API_DIR, { recursive: true });
      await pg.initialise();
      ok('Создан новый кластер apps/api/.pgdata');
    }
    await pg.start();
    state.pgStarted = true;
  } else {
    state.pgStarted = true;
  }
  if (shuttingDown) throw new UserError('Прервано');
  try {
    await pg.createDatabase(pgDb);
    ok(`База «${pgDb}» создана`);
  } catch {
    // уже существует
  }
  ok(`PostgreSQL готов на порту ${pgPort}`);

  // --- окружение дочерних процессов ---
  const webUrl = inCodespaces
    ? `https://${process.env.CODESPACE_NAME}-${args.port}.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN ?? 'app.github.dev'}`
    : `http://localhost:${args.port}`;
  const childEnv = {
    ...fileEnv,
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(args.apiPort),
    WEB_ORIGIN: webUrl,
    DATABASE_URL: buildDatabaseUrl(
      { POSTGRES_USER: pgUser, POSTGRES_PASSWORD: pgPassword, POSTGRES_DB: pgDb },
      pgPort,
    ),
    STORAGE_DRIVER: base.STORAGE_DRIVER || 'local',
    // абсолютный путь: в собранном dist корень репозитория вычисляется неверно (см. docs/LOCAL_RUN.md)
    MEDIA_LOCAL_DIR: path.resolve(ROOT, base.MEDIA_LOCAL_DIR || 'apps/api/.media'),
    // Яндекс ID в локальном режиме не нужен: пустые ключи = «вход через Яндекс недоступен»
    VOLNA_API_PORT: String(args.apiPort),
    ...(inCodespaces ? { VOLNA_ALLOW_ANY_HOST: '1' } : {}),
  };
  const password = childEnv.SEED_USER_PASSWORD;

  // --- миграции и сиды ---
  step('Миграции и сиды');
  const sequelizeCli = path.join(ROOT, 'node_modules', 'sequelize-cli', 'lib', 'sequelize');
  const stepOpts = { cwd: API_DIR, env: childEnv };
  const migrateOut = await runStep('миграции', [sequelizeCli, 'db:migrate'], stepOpts);
  const applied = migrateOut.filter((l) => /: migrated/.test(l)).length;
  ok(applied ? `Применено миграций: ${applied}` : 'Миграции актуальны');

  const plan = seedPlan();
  if (plan.hasDemoScript) {
    // базовые сиды отдельно, демо-каталог - его собственным скриптом
    await runStep('сиды', [sequelizeCli, 'db:seed', '--seed', ...plan.baseSeeds], stepOpts);
    ok('Сиды: жанры, тестовые пользователи');
    await runNpm('демо-каталог', ['run', 'seed:demo', '-w', '@volna/api'], stepOpts);
    ok('Демо-каталог загружен');
  } else {
    await runStep('сиды', [sequelizeCli, 'db:seed:all'], stepOpts);
    ok('Сиды: жанры, тестовые пользователи');
    if (plan.demoFiles.length === 0) {
      warn('Демо-каталога пока нет (скрипт seed:demo не найден) - каталог будет пустым.');
    }
  }
  if (shuttingDown) throw new UserError('Прервано');

  // --- сборка (только prod) ---
  if (prod) {
    step('Сборка API и web');
    await runNpm('сборка api', ['run', 'build', '-w', '@volna/api'], stepOpts);
    await runNpm('сборка web', ['run', 'build', '-w', '@volna/web'], { cwd: ROOT, env: childEnv });
    ok('Сборка готова');
  }

  // --- API ---
  step('Запуск API и web');
  const tsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const apiEnv = prod ? { ...childEnv, NODE_ENV: 'production' } : childEnv;
  const apiArgs = prod
    ? [path.join(API_DIR, 'dist', 'server.js')]
    : [tsx, 'watch', 'src/server.ts'];
  const api = spawnNode('api', c.blue, apiArgs, { cwd: API_DIR, env: apiEnv, echo: true });
  watchExit(api);
  await waitForHttp(`http://localhost:${args.apiPort}/api/health`, 90_000, 'API', api);

  // --- web ---
  const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const viteArgs = [
    vite,
    ...(prod ? ['preview'] : []),
    '--config',
    VITE_CONFIG,
    '--port',
    String(args.port),
    '--strictPort',
    ...(inCodespaces ? ['--host', '0.0.0.0'] : []),
  ];
  const web = spawnNode('web', c.magenta, viteArgs, { cwd: WEB_DIR, env: childEnv, echo: true });
  watchExit(web);
  await waitForHttp(`http://localhost:${args.port}/`, 90_000, 'web', web);
  await waitForHttp(`http://localhost:${args.port}/api/health`, 30_000, 'прокси web -> API');

  printBanner({ args, webUrl, password, prod });
  await new Promise(() => undefined); // дальше работаем до сигнала или падения процесса
}

// ---------- завершение ----------

const state = { pg: undefined, pgStarted: false };
let exitCode = 0;
let finishing;

function watchExit(entry) {
  entry.exited.then(({ code, signal }) => {
    if (shuttingDown) return;
    log('');
    log(
      c.red(
        `✗ Процесс ${entry.name} неожиданно завершился (код ${code ?? '-'}${signal ? `, сигнал ${signal}` : ''}).`,
      ),
    );
    if (entry.tail.length) {
      log('Последние строки вывода:');
      for (const l of entry.tail.slice(-15)) log(`  ${l}`);
    }
    void shutdown(1);
  });
}

function shutdown(code = 0) {
  if (finishing) return finishing;
  shuttingDown = true;
  exitCode = code;
  finishing = (async () => {
    if (running.size > 0 || state.pgStarted) {
      log('');
      step('Останавливаю сервисы...');
    }
    for (const entry of [...running]) killTree(entry.child);
    await Promise.race([
      Promise.all([...running].map((e) => e.exited)),
      new Promise((r) => setTimeout(r, 8000)),
    ]);
    if (state.pgStarted) {
      const stopped = await stopPostgres(state.pg);
      if (stopped) ok('PostgreSQL остановлен');
      else
        warn(
          'Не удалось остановить PostgreSQL корректно; при следующем запуске он будет подобран автоматически.',
        );
    }
    if (state.pgStarted) ok('Готово. Данные сохранены в apps/api/.pgdata');
    process.exit(exitCode);
  })();
  return finishing;
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  try {
    process.on(signal, () => void shutdown(0));
  } catch {
    /* сигнал не поддерживается на этой платформе */
  }
}

// «q» + Enter как запасной способ остановки (на Windows и в окружениях без Ctrl+C)
if (process.stdin.isTTY || process.env.VOLNA_LOCAL_STDIN === '1') {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (/^\s*(q|quit|exit|stop)\s*$/i.test(line)) void shutdown(0);
  });
  rl.on('close', () => undefined);
}

main().catch(async (err) => {
  if (!(shuttingDown && err instanceof UserError)) {
    log('');
    log(c.red(`✗ ${err instanceof UserError ? err.message : (err?.stack ?? err)}`));
    await shutdown(1);
  } else {
    await finishing;
  }
});
