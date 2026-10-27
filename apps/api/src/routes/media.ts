import { Router, type RequestHandler } from 'express';
import { sendStoredObject } from '../media/send.js';
import { BUCKETS, InvalidStorageKeyError, getStorage } from '../media/storage.js';
import { HttpError } from '../middleware/errors.js';

const COVER_CACHE_CONTROL = 'public, max-age=86400';

const getCover: RequestHandler = async (req, res) => {
  // Express 5: подстановка `*key` даёт массив сегментов пути
  const raw = req.params.key;
  const key = Array.isArray(raw) ? raw.join('/') : String(raw ?? '');
  try {
    await sendStoredObject(req, res, getStorage(), BUCKETS.covers, key, {
      cacheControl: COVER_CACHE_CONTROL,
      headers: {
        // обложки подключаются и с других origin (CDN/Vite dev), SVG не должен исполнять скрипты
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  } catch (error) {
    // небезопасный ключ (.., абсолютный путь, спецсимволы) - для клиента просто «нет файла»
    if (error instanceof InvalidStorageKeyError) {
      throw new HttpError(404, 'NOT_FOUND', 'Файл не найден');
    }
    throw error;
  }
};

/** Монтируется на `/media`: публичные обложки. */
export function createMediaRouter(): Router {
  const router = Router();
  router.get('/covers/*key', getCover);
  return router;
}
