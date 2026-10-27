import { env } from '../config/env.js';
import { LocalStorage } from './storage-local.js';
import { S3Storage } from './storage-s3.js';
import type { Storage, StorageDriverName } from './storage-types.js';

export * from './storage-types.js';

export const BUCKETS = {
  audio: env.S3_BUCKET_AUDIO,
  audioOriginal: env.S3_BUCKET_AUDIO_ORIGINAL,
  covers: env.S3_BUCKET_COVERS,
} as const;

let instance: Storage | undefined;

/** Активное хранилище (создаётся лениво по STORAGE_DRIVER). */
export function getStorage(): Storage {
  instance ??= createStorage(env.STORAGE_DRIVER);
  return instance;
}

/** Подмена хранилища (тесты, скрипты). undefined - вернуться к драйверу из окружения. */
export function setStorage(storage: Storage | undefined): void {
  instance = storage;
}

export function createStorage(driver: StorageDriverName): Storage {
  return driver === 's3' ? new S3Storage() : new LocalStorage(env.MEDIA_LOCAL_DIR);
}

/** Состояние активного драйвера для /api/health. */
export async function checkStorage(): Promise<boolean> {
  try {
    return await getStorage().check();
  } catch {
    return false;
  }
}
