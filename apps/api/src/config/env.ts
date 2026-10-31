import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

/** Package.json с полем workspaces - признак корня монорепозитория. */
function isWorkspaceRoot(dir: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      workspaces?: unknown;
    };
    return pkg.workspaces !== undefined;
  } catch {
    return false;
  }
}

/**
 * Корень репозитория: явная VOLNA_ROOT, иначе подъём от файла вверх до package.json с "workspaces"
 * (работает и из src/ при tsx, и из собранного dist/, где глубина другая); если не нашли
 * (например, образ без корневого package.json) - текущий каталог процесса.
 */
function findRootDir(): string {
  const explicit = process.env.VOLNA_ROOT;
  if (explicit) return path.resolve(explicit);
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (isWorkspaceRoot(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return process.cwd();
    dir = parent;
  }
}

const rootDir = findRootDir();
dotenv.config({ path: path.join(rootDir, '.env'), quiet: true });

// пустое значение в .env (`KEY=`) считаем «не задано»
const emptyAsUndefined = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

// флаг «включено»: 1 / true (регистр не важен); пусто и всё остальное - выключено
const flag = (defaultValue: boolean) =>
  z.preprocess((value) => {
    if (value === undefined || value === '') return defaultValue;
    return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
  }, z.boolean());

function boolFlag(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  // адрес сайта (CORS и ссылки). Если не задан: RENDER_EXTERNAL_URL (его выставляет Render), иначе localhost
  WEB_ORIGIN: emptyAsUndefined(z.string().url().optional()),
  // «всё в одном»: API сам отдаёт собранный фронт (WEB_DIST_DIR) и SPA-фолбэк, сайт и API на одном origin
  SERVE_WEB: flag(false),
  // каталог со сборкой фронта; относительный путь считается от корня репозитория
  WEB_DIST_DIR: z.string().min(1).default('apps/web/dist'),
  // при старте контейнера (infra/render/start.sh) создать жанры и демо-каталог; читает только bootstrap
  SEED_ON_START: flag(false),
  DATABASE_URL: z.string().default('postgres://volna:volna@localhost:5432/volna'),
  JWT_ACCESS_SECRET: z.string().min(1).default('change-me-access'),
  JWT_REFRESH_SECRET: z.string().min(1).default('change-me-refresh'),
  S3_ENDPOINT: z.string().url().default('http://localhost:9000'),
  S3_REGION: z.string().default('us-east-1'),
  // адресация бакетов через путь (MinIO, Supabase Storage). false - через поддомен (AWS S3)
  S3_FORCE_PATH_STYLE: flag(true),
  S3_ACCESS_KEY: z.string().default('volna'),
  S3_SECRET_KEY: z.string().default('volna-secret'),
  S3_BUCKET_AUDIO: z.string().default('audio'),
  S3_BUCKET_AUDIO_ORIGINAL: z.string().default('audio-original'),
  S3_BUCKET_COVERS: z.string().default('covers'),
  // адрес MinIO, доступный браузеру (для presigned URL); по умолчанию - S3_ENDPOINT
  S3_PUBLIC_ENDPOINT: emptyAsUndefined(z.string().url().optional()),
  // TTL presigned URL, секунд (не более часа)
  S3_PRESIGN_TTL_SEC: z.coerce.number().int().min(1).max(3600).default(1800),
  // драйвер хранилища: local (папка на диске) | s3 (MinIO). По умолчанию: s3 в production, иначе local
  STORAGE_DRIVER: emptyAsUndefined(z.enum(['local', 's3']).optional()),
  // корень файлов драйвера local; относительный путь считается от корня репозитория
  MEDIA_LOCAL_DIR: z.string().min(1).default('apps/api/.media'),
  YANDEX_CLIENT_ID: z.string().default(''),
  YANDEX_CLIENT_SECRET: z.string().default(''),
  // по умолчанию <WEB_ORIGIN>/auth/yandex/callback
  YANDEX_REDIRECT_URI: emptyAsUndefined(z.string().optional()),
  JAMENDO_CLIENT_ID: z.string().default(''),
  // минимальная пауза между запросами к Jamendo (лимиты API), мс
  JAMENDO_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(600),
  // импорт плейлистов Spotify по ссылке (client credentials); без ключей - SOURCE_NOT_CONFIGURED
  SPOTIFY_CLIENT_ID: z.string().default(''),
  SPOTIFY_CLIENT_SECRET: z.string().default(''),
  // фоновый догон фото артистов и превью обложек Jamendo при старте сервера
  JAMENDO_BACKFILL: flag(true),
  // каталог Jamendo заморожен: живая догрузка и автоимпорт на старте выключены по умолчанию
  JAMENDO_LIVE: flag(false),
  JAMENDO_AUTOIMPORT: flag(false),
  // Audius: автоимпорт trending на старте и живая догрузка; по умолчанию включены в production
  AUDIUS_IMPORT: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  AUDIUS_LIVE: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  AUDIUS_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(200),
  // Deezer (превью 30 с): автоимпорт чартов на старте и живая догрузка; по умолчанию включены в production
  DEEZER_IMPORT: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  DEEZER_LIVE: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  DEEZER_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(150),
  // потолок jamendo-треков в каталоге: выше живая догрузка и автоимпорт ничего не импортируют
  JAMENDO_MAX_TRACKS: z.coerce.number().int().min(0).default(6000),
  // лимит import/parse|link|match: запросов на пользователя за окно
  RATE_LIMIT_IMPORT_MAX: z.coerce.number().int().min(1).default(10),
  // стоимость bcrypt (в тестах понижается через BCRYPT_COST=4)
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  // лимиты частоты запросов (docs/API.md, «Лимиты частоты»)
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1).default(60_000),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().min(1).default(10),
  RATE_LIMIT_REFRESH_MAX: z.coerce.number().int().min(1).default(30),
  // гостевые stream-url, на IP за окно
  RATE_LIMIT_GUEST_STREAM_MAX: z.coerce.number().int().min(1).default(120),
  // демо-каталог: on|off; по умолчанию off в production при заданном JAMENDO_CLIENT_ID, иначе on
  DEMO_CATALOG: emptyAsUndefined(z.enum(['on', 'off']).optional()),
  // число доверенных прокси перед API (1 - за Nginx); 0 - X-Forwarded-For игнорируется
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Некорректные переменные окружения:', z.treeifyError(parsed.error));
  process.exit(1);
}

const webOrigin = (
  parsed.data.WEB_ORIGIN ??
  process.env.RENDER_EXTERNAL_URL ??
  'http://localhost:5173'
).replace(/\/+$/, '');

export const env = {
  ...parsed.data,
  WEB_ORIGIN: webOrigin,
  YANDEX_REDIRECT_URI: parsed.data.YANDEX_REDIRECT_URI ?? `${webOrigin}/auth/yandex/callback`,
  WEB_DIST_DIR: path.resolve(rootDir, parsed.data.WEB_DIST_DIR),
  STORAGE_DRIVER:
    parsed.data.STORAGE_DRIVER ?? (parsed.data.NODE_ENV === 'production' ? 's3' : 'local'),
  S3_PUBLIC_ENDPOINT: parsed.data.S3_PUBLIC_ENDPOINT ?? parsed.data.S3_ENDPOINT,
  MEDIA_LOCAL_DIR: path.resolve(rootDir, parsed.data.MEDIA_LOCAL_DIR),
  AUDIUS_IMPORT: boolFlag(parsed.data.AUDIUS_IMPORT, parsed.data.NODE_ENV === 'production'),
  AUDIUS_LIVE: boolFlag(parsed.data.AUDIUS_LIVE, parsed.data.NODE_ENV === 'production'),
  DEEZER_IMPORT: boolFlag(parsed.data.DEEZER_IMPORT, parsed.data.NODE_ENV === 'production'),
  DEEZER_LIVE: boolFlag(parsed.data.DEEZER_LIVE, parsed.data.NODE_ENV === 'production'),
  DEMO_CATALOG:
    parsed.data.DEMO_CATALOG ??
    (parsed.data.NODE_ENV === 'production' && parsed.data.JAMENDO_CLIENT_ID ? 'off' : 'on'),
};

if (
  env.NODE_ENV === 'production' &&
  [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET].some((s) => s.startsWith('change-me'))
) {
  console.error('В production нужно задать JWT_ACCESS_SECRET и JWT_REFRESH_SECRET');
  process.exit(1);
}
