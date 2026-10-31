import { Router } from 'express';
import type { ApiSuccess, PublicConfigDto } from '@volna/shared';
import { env } from '../config/env.js';

/** Публичный конфиг (docs/API.md, раздел Config). Монтируется на `/api/config`. */
export const configRouter = Router();

configRouter.get('/', (_req, res) => {
  const body: ApiSuccess<PublicConfigDto> = {
    data: {
      yandexEnabled: Boolean(env.YANDEX_CLIENT_ID && env.YANDEX_CLIENT_SECRET),
      spotifyImportEnabled: Boolean(env.SPOTIFY_CLIENT_ID && env.SPOTIFY_CLIENT_SECRET),
    },
  };
  res.set('Cache-Control', 'public, max-age=300').json(body);
});
