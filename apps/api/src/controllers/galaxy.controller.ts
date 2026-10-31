import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { RequestHandler } from 'express';
import { galaxyQuerySchema } from '@volna/shared';
import { buildGalaxy } from '../services/galaxy.service.js';

/** GET /api/me/galaxy: ETag по телу (без generatedAt), gzip вручную, private-кэш на минуту. */
export const getGalaxy: RequestHandler = async (req, res) => {
  const { limit } = galaxyQuerySchema.parse(req.query);
  const { data, meta } = await buildGalaxy(req.user!.id, limit);
  const etag = `"${createHash('sha1')
    .update(JSON.stringify({ data, total: meta.total }))
    .digest('base64url')}"`;
  res.set({ 'Cache-Control': 'private, max-age=60', ETag: etag, Vary: 'Accept-Encoding' });
  if (req.fresh) {
    res.status(304).end();
    return;
  }
  const body = Buffer.from(JSON.stringify({ data, meta }));
  res.status(200).type('application/json');
  if (req.acceptsEncodings('gzip') === 'gzip') {
    res.set('Content-Encoding', 'gzip').send(gzipSync(body, { level: 5 }));
  } else {
    res.send(body);
  }
};
