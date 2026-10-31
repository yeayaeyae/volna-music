import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import type { Storage } from '../media/storage-types.js';

/** Максимальный размер скачиваемого mp3 и обложки (защита диска от аномально больших ответов). */
export const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
export const MAX_COVER_BYTES = 10 * 1024 * 1024;
export const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Ширина превью обложки, px. */
export const THUMB_WIDTH = 200;

export const isHttpUrl = (value: string) => /^https?:\/\//i.test(value);

export const COVER_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface Downloaded {
  key: string;
  size: number;
}

/** Скачивает URL потоком прямо в хранилище, в память файл не читается. */
export async function downloadToStorage(options: {
  fetchImpl: typeof fetch;
  storage: Storage;
  url: string;
  bucket: string;
  /** ключ по Content-Type ответа; null - тип не подходит */
  keyFor: (contentType: string) => string | null;
  maxBytes: number;
}): Promise<Downloaded> {
  const response = await options.fetchImpl(options.url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    redirect: 'follow',
  });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const contentType = (response.headers.get('content-type') ?? '')
    .split(';')[0]!
    .trim()
    .toLowerCase();
  const key = options.keyFor(contentType);
  if (!key) throw new Error(`неподходящий Content-Type: ${contentType || 'пусто'}`);
  const body = Readable.fromWeb(response.body as unknown as WebReadableStream);
  const { size } = await options.storage.put(options.bucket, key, body, contentType, {
    maxBytes: options.maxBytes,
  });
  return { key, size };
}

/**
 * Адрес превью: тот же URL Jamendo с параметром `width=200`
 * (`https://usercontent.jamendo.com/?type=album&id=1&width=500` -> `…&width=200`).
 * Чужие хосты и не-URL - null.
 */
export function thumbImageUrl(image: string, width = THUMB_WIDTH): string | null {
  try {
    const url = new URL(image);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.hostname !== 'jamendo.com' && !url.hostname.endsWith('.jamendo.com')) return null;
    url.searchParams.set('width', String(width));
    return url.toString();
  } catch {
    return null;
  }
}
