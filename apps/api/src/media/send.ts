import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { HttpError } from '../middleware/errors.js';
import { parseRange } from './range.js';
import { StorageNotFoundError, type Storage, type StorageObjectInfo } from './storage-types.js';

export interface SendOptions {
  /** значение Cache-Control */
  cacheControl: string;
  /** дополнительные заголовки ответа */
  headers?: Record<string, string>;
}

const notFound = () => new HttpError(404, 'NOT_FOUND', 'Файл не найден');

/** ETag из If-None-Match без W/-префикса и кавычек для слабого сравнения. */
const normalizeEtag = (tag: string) => tag.trim().replace(/^W\//, '');

function matchesIfNoneMatch(header: string, etag: string): boolean {
  if (header.trim() === '*') return true;
  return header.split(',').some((tag) => normalizeEtag(tag) === normalizeEtag(etag));
}

/** Объект не изменился с момента, о котором сообщил клиент (If-None-Match важнее If-Modified-Since). */
function isNotModified(req: Request, info: StorageObjectInfo): boolean {
  const noneMatch = req.get('if-none-match');
  if (noneMatch !== undefined) return matchesIfNoneMatch(noneMatch, info.etag);
  const since = req.get('if-modified-since');
  if (since !== undefined) {
    const sinceMs = Date.parse(since);
    return (
      Number.isFinite(sinceMs) && Math.floor(info.lastModified.getTime() / 1000) * 1000 <= sinceMs
    );
  }
  return false;
}

/** If-Range: Range применяется, только если объект не менялся (сильное сравнение ETag или точная дата). */
function ifRangeAllowsRange(req: Request, info: StorageObjectInfo): boolean {
  const ifRange = req.get('if-range');
  if (ifRange === undefined) return true;
  if (ifRange.startsWith('"')) return ifRange === info.etag;
  const ms = Date.parse(ifRange);
  return Number.isFinite(ms) && ms === Math.floor(info.lastModified.getTime() / 1000) * 1000;
}

/**
 * Отдаёт объект хранилища клиенту: 200/206 (Range), 304, 416, HEAD, ETag и Last-Modified.
 * Тело передаётся потоком, файл в память не читается.
 */
export async function sendStoredObject(
  req: Request,
  res: Response,
  storage: Storage,
  bucket: string,
  key: string,
  options: SendOptions,
): Promise<void> {
  const info = await storage.head(bucket, key);
  if (!info) throw notFound();

  const range = ifRangeAllowsRange(req, info)
    ? parseRange(req.get('range'), info.size)
    : ({ kind: 'none' } as const);
  if (range.kind === 'unsatisfiable') {
    res.set('Content-Range', `bytes */${info.size}`);
    throw new HttpError(416, 'RANGE_NOT_SATISFIABLE', 'Запрошенный диапазон недоступен');
  }

  res.set({
    'Accept-Ranges': 'bytes',
    ETag: info.etag,
    'Last-Modified': info.lastModified.toUTCString(),
    'Cache-Control': options.cacheControl,
    ...options.headers,
  });

  if (isNotModified(req, info)) {
    res.status(304).end();
    return;
  }

  res.type(info.contentType);
  if (range.kind === 'ok') {
    const { start, end } = range.range;
    res.status(206);
    res.set('Content-Range', `bytes ${start}-${end}/${info.size}`);
    res.set('Content-Length', String(end - start + 1));
  } else {
    res.status(200);
    res.set('Content-Length', String(info.size));
  }

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  let object;
  try {
    object = await storage.get(bucket, key, range.kind === 'ok' ? range.range : undefined);
  } catch (error) {
    // файл исчез между head и get
    if (error instanceof StorageNotFoundError) {
      res.removeHeader('Content-Length');
      res.removeHeader('Content-Range');
      throw notFound();
    }
    throw error;
  }

  try {
    await pipeline(object.stream, res);
  } catch (error) {
    // клиент оборвал загрузку (перемотка, закрытие вкладки) - это штатная ситуация
    if ((error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') {
      res.destroy(error as Error);
    }
  }
}
