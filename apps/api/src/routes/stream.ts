import { Router, type Request, type RequestHandler, type Response } from 'express';
import {
  idParamSchema,
  listenBodySchema,
  type ApiSuccess,
  type ListenResponse,
  type StreamUrlResponse,
} from '@volna/shared';
import { env } from '../config/env.js';
import { recordListen } from '../media/listen.js';
import { sendStoredObject } from '../media/send.js';
import { BUCKETS, getStorage } from '../media/storage.js';
import { signStreamToken, verifyStreamToken } from '../media/stream-token.js';
import { HttpError } from '../middleware/errors.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { accountBlocked } from '../services/session.service.js';
import { getDeezerPreviewUrl } from '../services/deezer-live.service.js';
import { findPlayableTrack } from '../services/tracks.service.js';
import { findUserById } from '../services/user.service.js';

const unauthorized = () => new HttpError(401, 'UNAUTHORIZED', 'Требуется авторизация');
const trackNotFound = () => new HttpError(404, 'NOT_FOUND', 'Трек не найден');

/** Кэш аудио в браузере (драйвер local): частные данные, короткое время. */
const AUDIO_CACHE_CONTROL = 'private, max-age=600';

function parseTrackId(req: Request): number {
  const parsed = idParamSchema.safeParse(req.params);
  if (!parsed.success) throw trackNotFound();
  return parsed.data.id;
}

/**
 * Доступ к потоку: подписанный `?token=` из stream-url (для `<audio src>`) либо обычный Bearer.
 * Токен действует только для одного трека; пользователь перечитывается из БД (блокировка действует сразу).
 */
const streamAuth: RequestHandler = async (req, res, next) => {
  const token = typeof req.query.token === 'string' ? req.query.token : undefined;
  if (token === undefined) return requireAuth(req, res, next);

  const claims = await verifyStreamToken(token);
  const parsedId = idParamSchema.safeParse(req.params);
  if (!claims || !parsedId.success || claims.trackId !== parsedId.data.id) throw unauthorized();

  if (claims.userId !== null) {
    const user = await findUserById(claims.userId);
    if (!user) throw unauthorized();
    if (user.blockedAt) throw accountBlocked();
    req.user = user;
  }
  next();
};

/**
 * Внешний адрес для заголовка Location: http(s) без управляющих символов; не-ASCII символы
 * кодируются через WHATWG URL (Node не принимает их в заголовке). Непригодный адрес - null.
 * ASCII-адрес отдаётся как есть.
 */
function externalLocation(value: string): string | null {
  if (!/^https?:\/\//i.test(value)) return null;
  // управляющие символы (CR/LF и др.) - возможная попытка внедрить заголовок
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
  }
  if (!/[^ -~]/.test(value)) return value; // только печатный ASCII - отдаём как есть
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Редирект без тела: в теле стандартного res.redirect была бы вся ссылка (с подписью). */
function redirect(res: Response, location: string): void {
  res.status(302).set({ Location: location, 'Cache-Control': 'no-store' }).end();
}

const getStreamUrl: RequestHandler = async (req, res) => {
  const trackId = parseTrackId(req);
  const track = await findPlayableTrack(trackId);
  if (!track.audioKey && !track.audioUrl) throw trackNotFound();

  const { token, expiresAt } = await signStreamToken(req.user?.id ?? null, trackId);
  const body: ApiSuccess<StreamUrlResponse> = {
    data: {
      url: `/api/tracks/${trackId}/stream?token=${token}`,
      expiresAt: expiresAt.toISOString(),
    },
  };
  res.set('Cache-Control', 'no-store').json(body);
};

const getStream: RequestHandler = async (req, res) => {
  const trackId = parseTrackId(req);
  const track = await findPlayableTrack(trackId);

  if (track.audioKey) {
    const storage = getStorage();
    if (storage.presignGet) {
      // S3: клиент ходит в MinIO напрямую по короткоживущей ссылке (Range обрабатывает MinIO)
      const url = await storage.presignGet(BUCKETS.audio, track.audioKey, env.S3_PRESIGN_TTL_SEC);
      redirect(res, url);
      return;
    }
    await sendStoredObject(req, res, storage, BUCKETS.audio, track.audioKey, {
      cacheControl: AUDIO_CACHE_CONTROL,
      headers: { 'Cross-Origin-Resource-Policy': 'cross-origin' },
    });
    return;
  }

  // Deezer: превью подписано и протухает - берём свежее при каждом стриме (кэш 10 минут)
  if (track.source === 'deezer') {
    const preview = track.externalId ? await getDeezerPreviewUrl(track.externalId) : null;
    if (!preview) throw trackNotFound();
    redirect(res, preview);
    return;
  }

  // внешний источник (Jamendo без --copy-audio)
  const location = track.audioUrl ? externalLocation(track.audioUrl) : null;
  if (location) {
    redirect(res, location);
    return;
  }
  throw trackNotFound();
};

const postListen: RequestHandler = async (req, res) => {
  const trackId = parseTrackId(req);
  const input = listenBodySchema.parse(req.body ?? {});
  const track = await findPlayableTrack(trackId);
  if (!req.user) {
    // гость: ничего не пишем, но и не 401
    const guest: ApiSuccess<ListenResponse> = { data: { recorded: false, counted: false } };
    res.json(guest);
    return;
  }
  const result = await recordListen({
    userId: req.user.id,
    trackId,
    durationSec: track.durationSec,
    ...input,
  });
  const body: ApiSuccess<ListenResponse> = { data: result };
  res.json(body);
};

/** Монтируется на `/api/tracks`. */
export function createStreamRouter(guestLimiter?: RequestHandler): Router {
  const router = Router();
  router.get('/:id/stream-url', ...(guestLimiter ? [guestLimiter] : []), optionalAuth, getStreamUrl);
  router.get('/:id/stream', streamAuth, getStream);
  router.post('/:id/listen', optionalAuth, postListen);
  return router;
}
