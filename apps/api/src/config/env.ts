import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
dotenv.config({ path: path.join(rootDir, '.env'), quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().default('postgres://volna:volna@localhost:5432/volna'),
  JWT_ACCESS_SECRET: z.string().min(1).default('change-me-access'),
  JWT_REFRESH_SECRET: z.string().min(1).default('change-me-refresh'),
  S3_ENDPOINT: z.string().url().default('http://localhost:9000'),
  S3_REGION: z.string().default('us-east-1'),
  S3_ACCESS_KEY: z.string().default('volna'),
  S3_SECRET_KEY: z.string().default('volna-secret'),
  S3_BUCKET_AUDIO: z.string().default('audio'),
  S3_BUCKET_AUDIO_ORIGINAL: z.string().default('audio-original'),
  S3_BUCKET_COVERS: z.string().default('covers'),
  YANDEX_CLIENT_ID: z.string().default(''),
  YANDEX_CLIENT_SECRET: z.string().default(''),
  YANDEX_REDIRECT_URI: z.string().default('http://localhost:5173/auth/yandex/callback'),
  JAMENDO_CLIENT_ID: z.string().default(''),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Некорректные переменные окружения:', z.treeifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;

if (
  env.NODE_ENV === 'production' &&
  [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET].some((s) => s.startsWith('change-me'))
) {
  console.error('В production нужно задать JWT_ACCESS_SECRET и JWT_REFRESH_SECRET');
  process.exit(1);
}
