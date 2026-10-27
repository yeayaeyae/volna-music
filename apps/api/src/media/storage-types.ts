import type { Readable } from 'node:stream';

/**
 * Абстракция файлового хранилища. Два драйвера:
 *  - `local` - папка на диске (MEDIA_LOCAL_DIR): разработка, тесты, работа без Docker;
 *  - `s3`    - MinIO / любое S3-совместимое хранилище (production).
 * Выбор - переменная STORAGE_DRIVER; код приложения работает только с интерфейсом Storage.
 */

export type StorageDriverName = 'local' | 's3';

/** Диапазон байт, обе границы включительно (как в HTTP Range). */
export interface ByteRange {
  start: number;
  end: number;
}

export interface StorageObjectInfo {
  /** полный размер объекта, байт */
  size: number;
  contentType: string;
  etag: string;
  lastModified: Date;
}

export interface StorageReadResult extends StorageObjectInfo {
  stream: Readable;
  /** фактически отданный диапазон (null - объект целиком) */
  range: ByteRange | null;
  /** сколько байт будет в stream */
  contentLength: number;
}

export type StorageBody = Readable | Buffer | Uint8Array | string;

export interface PutOptions {
  /** потоковая запись прервётся ошибкой, если данных окажется больше */
  maxBytes?: number;
}

export interface Storage {
  readonly driver: StorageDriverName;
  /** создаёт бакеты/каталоги, если их нет (идемпотентно) */
  init(buckets: string[]): Promise<void>;
  /** записывает объект (поток, буфер или строка); возвращает размер в байтах */
  put(
    bucket: string,
    key: string,
    body: StorageBody,
    contentType: string,
    options?: PutOptions,
  ): Promise<{ size: number }>;
  /** читает объект (целиком или диапазон); бросает StorageNotFoundError */
  get(bucket: string, key: string, range?: ByteRange): Promise<StorageReadResult>;
  /** метаданные объекта или null, если его нет */
  head(bucket: string, key: string): Promise<StorageObjectInfo | null>;
  /** удаляет объект; отсутствие объекта не ошибка */
  delete(bucket: string, key: string): Promise<void>;
  exists(bucket: string, key: string): Promise<boolean>;
  /**
   * Временная прямая ссылка на объект (presigned URL). Есть только у драйверов, где клиент может
   * ходить в хранилище напрямую (s3); у local - undefined, и аудио отдаёт сам API.
   */
  presignGet?(bucket: string, key: string, ttlSec: number): Promise<string>;
  /** проверка доступности для /api/health */
  check(): Promise<boolean>;
}

export class StorageNotFoundError extends Error {
  constructor(bucket: string, key: string) {
    super(`Объект не найден: ${bucket}/${key}`);
    this.name = 'StorageNotFoundError';
  }
}

/** Небезопасное имя бакета или ключа (path traversal и т. п.). */
export class InvalidStorageKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidStorageKeyError';
  }
}

export class StorageLimitError extends Error {
  constructor(maxBytes: number) {
    super(`Превышен допустимый размер объекта (${maxBytes} байт)`);
    this.name = 'StorageLimitError';
  }
}

const BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
// Сегмент ключа начинается с буквы/цифры: нет '.', '..', скрытых файлов и служебных временных файлов.
// Разрешены только безопасные символы, пригодные и для S3, и для файловой системы Windows.
const KEY_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_KEY_LENGTH = 500;

export function assertValidBucket(bucket: string): void {
  if (!BUCKET_RE.test(bucket) || bucket.includes('..')) {
    throw new InvalidStorageKeyError('Недопустимое имя бакета');
  }
}

export function assertValidKey(key: string): void {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) {
    throw new InvalidStorageKeyError('Недопустимый ключ объекта');
  }
  for (const segment of key.split('/')) {
    if (!KEY_SEGMENT_RE.test(segment)) {
      throw new InvalidStorageKeyError('Недопустимый ключ объекта');
    }
  }
}

const EXTENSION_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

/** Content-Type по расширению ключа (запасной вариант, когда тип не сохранён). */
export function contentTypeFromKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase() ?? '';
  return EXTENSION_TYPES[ext] ?? 'application/octet-stream';
}
