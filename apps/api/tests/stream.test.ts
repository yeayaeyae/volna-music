import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';
import { env } from '../src/config/env.js';
import { signAccessToken } from '../src/lib/tokens.js';
import { setStorage } from '../src/media/storage.js';
import type { Storage } from '../src/media/storage-types.js';
import { signStreamToken, STREAM_TOKEN_TTL_SEC } from '../src/media/stream-token.js';
import { Track, User, sequelize } from '../src/models/index.js';
import { bearer, createDbUser, makeApp } from './setup/auth-helpers.js';
import { truncateAll } from './setup/helpers.js';
import {
  binaryParser,
  bodyBuffer,
  createTrack,
  fakeAudio,
  useTempStorage,
  type TempStorage,
} from './setup/media-helpers.js';

const app = makeApp();
const AUDIO = fakeAudio(3000);

let temp: TempStorage;
let user: User;
let access: string;

beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
  await temp.storage.put('audio', 'demo/t1.mp3', AUDIO, 'audio/mpeg');
  user = await createDbUser();
  access = await signAccessToken(user.id, user.role);
});

afterEach(async () => {
  await temp.cleanup();
});

afterAll(async () => {
  await sequelize.close();
});

async function streamUrlFor(trackId: number, token = access) {
  const res = await request(app)
    .get(`/api/tracks/${trackId}/stream-url`)
    .set(...bearer(token));
  return res;
}

/** Относительный url из stream-url -> запрос с binary-парсером. */
function getStream(url: string) {
  return request(app).get(url).buffer(true).parse(binaryParser);
}

async function tokenUrl(trackId: number): Promise<string> {
  const res = await streamUrlFor(trackId);
  expect(res.status).toBe(200);
  return res.body.data.url as string;
}

describe('GET /api/tracks/:id/stream-url', () => {
  it('выдаёт подписанный url на 30 минут', async () => {
    const track = await createTrack();
    const before = Date.now();
    const res = await streamUrlFor(track.id);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data.url).toMatch(
      new RegExp(`^/api/tracks/${track.id}/stream\\?token=[\\w-]+\\.[\\w-]+\\.[\\w-]+$`),
    );
    const expiresAt = new Date(res.body.data.expiresAt).getTime();
    expect(expiresAt - before).toBeGreaterThan((STREAM_TOKEN_TTL_SEC - 5) * 1000);
    expect(expiresAt - before).toBeLessThanOrEqual((STREAM_TOKEN_TTL_SEC + 5) * 1000);
  });

  it('без входа - 401, с неверным токеном - 401', async () => {
    const track = await createTrack();
    const guest = await request(app).get(`/api/tracks/${track.id}/stream-url`);
    expect(guest.status).toBe(401);
    expect(guest.body.error.code).toBe('UNAUTHORIZED');
    expect((await streamUrlFor(track.id, 'garbage')).status).toBe(401);
  });

  it('заблокированный пользователь - 403', async () => {
    const track = await createTrack();
    await user.update({ blockedAt: new Date() });
    const res = await streamUrlFor(track.id);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_BLOCKED');
  });

  it.each(['processing', 'pending_moderation', 'rejected'] as const)(
    'трек в статусе %s - 404',
    async (status) => {
      const track = await createTrack({ status });
      const res = await streamUrlFor(track.id);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    },
  );

  it.each(['abc', '0', '-1', '1.5', '99999999999'])('некорректный id %s - 404', async (id) => {
    const res = await request(app)
      .get(`/api/tracks/${id}/stream-url`)
      .set(...bearer(access));
    expect(res.status).toBe(404);
  });

  it('несуществующий трек - 404', async () => {
    expect((await streamUrlFor(987654)).status).toBe(404);
  });
});

describe('GET /api/tracks/:id/stream (драйвер local)', () => {
  it('200: файл целиком с заголовками кэширования и Range', async () => {
    const track = await createTrack();
    const res = await getStream(await tokenUrl(track.id));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^audio\/mpeg/);
    expect(res.headers['content-length']).toBe('3000');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.headers['cache-control']).toBe('private, max-age=600');
    expect(res.headers.etag).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
    expect(res.headers['last-modified']).toBeTruthy();
    expect(bodyBuffer(res).equals(AUDIO)).toBe(true);
  });

  it('Bearer вместо token тоже работает', async () => {
    const track = await createTrack();
    const res = await request(app)
      .get(`/api/tracks/${track.id}/stream`)
      .set(...bearer(access))
      .buffer(true)
      .parse(binaryParser);
    expect(res.status).toBe(200);
    expect(bodyBuffer(res).length).toBe(3000);
  });

  describe('Range', () => {
    const cases: Array<[string, number, number]> = [
      ['bytes=0-1023', 0, 1023],
      ['bytes=0-0', 0, 0],
      ['bytes=1000-1999', 1000, 1999],
      ['bytes=2500-', 2500, 2999],
      ['bytes=-100', 2900, 2999],
      ['bytes=2990-999999', 2990, 2999],
    ];
    it.each(cases)('%s -> 206 %i-%i', async (range, start, end) => {
      const track = await createTrack();
      const res = await getStream(await tokenUrl(track.id)).set('Range', range);
      expect(res.status).toBe(206);
      expect(res.headers['content-range']).toBe(`bytes ${start}-${end}/3000`);
      expect(res.headers['content-length']).toBe(String(end - start + 1));
      expect(res.headers['accept-ranges']).toBe('bytes');
      expect(res.headers['content-type']).toMatch(/^audio\/mpeg/);
      expect(bodyBuffer(res).equals(AUDIO.subarray(start, end + 1))).toBe(true);
    });

    it.each(['bytes=3000-', 'bytes=4000-5000', 'bytes=10-5', 'bytes=-0', 'bytes=abc'])(
      '%s -> 416 с Content-Range: bytes */3000',
      async (range) => {
        const track = await createTrack();
        const res = await getStream(await tokenUrl(track.id)).set('Range', range);
        expect(res.status).toBe(416);
        expect(res.headers['content-range']).toBe('bytes */3000');
        const body = JSON.parse(bodyBuffer(res).toString());
        expect(body.error.code).toBe('RANGE_NOT_SATISFIABLE');
      },
    );

    it('несколько диапазонов и чужая единица игнорируются: 200 целиком', async () => {
      const track = await createTrack();
      const url = await tokenUrl(track.id);
      const multi = await getStream(url).set('Range', 'bytes=0-1,5-6');
      expect(multi.status).toBe(200);
      expect(bodyBuffer(multi).length).toBe(3000);
      const unit = await getStream(url).set('Range', 'items=0-1');
      expect(unit.status).toBe(200);
    });

    it('If-Range: совпавший ETag сохраняет Range, несовпавший - отдаёт файл целиком', async () => {
      const track = await createTrack();
      const url = await tokenUrl(track.id);
      const first = await getStream(url);
      const etag = first.headers.etag as string;

      const match = await getStream(url).set('Range', 'bytes=0-9').set('If-Range', etag);
      expect(match.status).toBe(206);
      const mismatch = await getStream(url).set('Range', 'bytes=0-9').set('If-Range', '"other"');
      expect(mismatch.status).toBe(200);
      expect(bodyBuffer(mismatch).length).toBe(3000);
    });
  });

  it('If-None-Match / If-Modified-Since -> 304', async () => {
    const track = await createTrack();
    const url = await tokenUrl(track.id);
    const first = await getStream(url);
    const notModified = await getStream(url).set('If-None-Match', first.headers.etag as string);
    expect(notModified.status).toBe(304);
    expect(bodyBuffer(notModified).length).toBe(0);
    const since = await getStream(url).set(
      'If-Modified-Since',
      first.headers['last-modified'] as string,
    );
    expect(since.status).toBe(304);
    const changed = await getStream(url).set('If-None-Match', '"different"');
    expect(changed.status).toBe(200);
  });

  it('HEAD отвечает заголовками без тела', async () => {
    const track = await createTrack();
    const url = await tokenUrl(track.id);
    const res = await request(app).head(url);
    expect(res.status).toBe(200);
    expect(res.headers['content-length']).toBe('3000');
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.text ?? '').toBe('');
  });

  describe('проверка токена', () => {
    it('без токена и без Bearer - 401', async () => {
      const track = await createTrack();
      const res = await request(app).get(`/api/tracks/${track.id}/stream`);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('мусорный токен - 401', async () => {
      const track = await createTrack();
      const res = await request(app).get(`/api/tracks/${track.id}/stream?token=abc`);
      expect(res.status).toBe(401);
    });

    it('истёкший токен - 401', async () => {
      const track = await createTrack();
      const hourAgo = new Date(Date.now() - 3600 * 1000);
      const { token } = await signStreamToken(user.id, track.id, hourAgo);
      const res = await request(app).get(`/api/tracks/${track.id}/stream?token=${token}`);
      expect(res.status).toBe(401);
    });

    it('токен действует до истечения TTL и перестаёт действовать после', async () => {
      const track = await createTrack();
      const almost = new Date(Date.now() - (STREAM_TOKEN_TTL_SEC - 60) * 1000);
      const ok = await signStreamToken(user.id, track.id, almost);
      expect(
        (await request(app).get(`/api/tracks/${track.id}/stream?token=${ok.token}`)).status,
      ).toBe(200);
      const late = new Date(Date.now() - (STREAM_TOKEN_TTL_SEC + 60) * 1000);
      const expired = await signStreamToken(user.id, track.id, late);
      expect(
        (await request(app).get(`/api/tracks/${track.id}/stream?token=${expired.token}`)).status,
      ).toBe(401);
    });

    it('токен другого трека - 401', async () => {
      const a = await createTrack();
      const b = await createTrack();
      const { token } = await signStreamToken(user.id, a.id);
      const res = await request(app).get(`/api/tracks/${b.id}/stream?token=${token}`);
      expect(res.status).toBe(401);
    });

    it('access-токен в query и stream-токен в Bearer не принимаются', async () => {
      const track = await createTrack();
      expect(
        (await request(app).get(`/api/tracks/${track.id}/stream?token=${access}`)).status,
      ).toBe(401);
      const { token } = await signStreamToken(user.id, track.id);
      const res = await request(app)
        .get(`/api/tracks/${track.id}/stream`)
        .set(...bearer(token));
      expect(res.status).toBe(401);
    });

    it('токен без aud, подписанный тем же секретом, не принимается', async () => {
      const track = await createTrack();
      const forged = await new SignJWT({ tid: track.id })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(String(user.id))
        .setExpirationTime('10m')
        .sign(new TextEncoder().encode(env.JWT_ACCESS_SECRET));
      expect(
        (await request(app).get(`/api/tracks/${track.id}/stream?token=${forged}`)).status,
      ).toBe(401);
    });

    it('пользователь удалён - 401, заблокирован - 403', async () => {
      const track = await createTrack();
      const url = await tokenUrl(track.id);
      await user.update({ blockedAt: new Date() });
      const blocked = await request(app).get(url);
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.code).toBe('ACCOUNT_BLOCKED');
      await user.destroy();
      expect((await request(app).get(url)).status).toBe(401);
    });
  });

  describe('статус и источник аудио', () => {
    it.each(['processing', 'pending_moderation', 'rejected'] as const)(
      'трек %s с валидным токеном - 404',
      async (status) => {
        const track = await createTrack({ status });
        const { token } = await signStreamToken(user.id, track.id);
        const res = await request(app).get(`/api/tracks/${track.id}/stream?token=${token}`);
        expect(res.status).toBe(404);
      },
    );

    it('трек снят с публикации после выдачи ссылки - 404', async () => {
      const track = await createTrack();
      const url = await tokenUrl(track.id);
      await Track.update({ status: 'rejected' }, { where: { id: track.id } });
      expect((await request(app).get(url)).status).toBe(404);
    });

    it('файла нет в хранилище - 404', async () => {
      const track = await createTrack({ audioKey: 'demo/missing.mp3' });
      const res = await request(app).get(await tokenUrl(track.id));
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });

    it('внешний audio_url (без audio_key) - 302 на него', async () => {
      const external = 'https://prod-1.storage.jamendo.com/?trackid=1848357&format=mp32';
      const track = await createTrack({ audioKey: null, audioUrl: external });
      const res = await request(app).get(await tokenUrl(track.id));
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(external);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('небезопасный audio_url (не http/https) не используется как редирект', async () => {
      const track = await createTrack({ audioKey: null, audioUrl: 'javascript:alert(1)' });
      const res = await request(app).get(await tokenUrl(track.id));
      expect(res.status).toBe(404);
    });

    it('audio_key важнее audio_url', async () => {
      const track = await createTrack({
        audioKey: 'demo/t1.mp3',
        audioUrl: 'https://example.com/a.mp3',
      });
      const res = await getStream(await tokenUrl(track.id));
      expect(res.status).toBe(200);
    });
  });
});

describe('GET /api/tracks/:id/stream (драйвер с presigned URL)', () => {
  it('302 на presigned URL с TTL из конфигурации; тело ответа не содержит ссылки', async () => {
    const presigned =
      'http://minio.example/audio/demo/t1.mp3?X-Amz-Signature=deadbeef&X-Amz-Expires=1800';
    const presignGet = vi.fn().mockResolvedValue(presigned);
    setStorage({ driver: 's3', presignGet } as unknown as Storage);

    const track = await createTrack();
    const res = await request(app).get(await tokenUrl(track.id));
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(presigned);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text ?? '').not.toContain('X-Amz');
    expect(presignGet).toHaveBeenCalledWith('audio', 'demo/t1.mp3', env.S3_PRESIGN_TTL_SEC);
    expect(env.S3_PRESIGN_TTL_SEC).toBeLessThanOrEqual(3600);
  });
});

describe('GET /media/covers/*', () => {
  beforeEach(async () => {
    await temp.storage.put(
      'covers',
      'demo/album.svg',
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'image/svg+xml',
    );
    await temp.storage.put('covers', 'jamendo/7.jpg', fakeAudio(500), 'image/jpeg');
  });

  it('публично отдаёт обложку с кэшем на сутки', async () => {
    const res = await request(app)
      .get('/media/covers/jamendo/7.jpg')
      .buffer(true)
      .parse(binaryParser);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^image\/jpeg/);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.headers.etag).toBeTruthy();
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(bodyBuffer(res).length).toBe(500);
  });

  it('SVG отдаётся как image/svg+xml с CSP sandbox и nosniff', async () => {
    const res = await request(app).get('/media/covers/demo/album.svg');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^image\/svg\+xml/);
    expect(res.headers['content-security-policy']).toContain('sandbox');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('условный запрос -> 304', async () => {
    const first = await request(app).get('/media/covers/demo/album.svg');
    const res = await request(app)
      .get('/media/covers/demo/album.svg')
      .set('If-None-Match', first.headers.etag as string);
    expect(res.status).toBe(304);
  });

  it('нет файла - 404 в едином формате', async () => {
    const res = await request(app).get('/media/covers/demo/none.svg');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it.each([
    '/media/covers/..%2F..%2Fpackage.json',
    '/media/covers/%2e%2e/%2e%2e/secret',
    '/media/covers/demo/%2e%2e/%2e%2e/x.svg',
    '/media/covers/.meta/covers/demo/album.svg.json',
    '/media/covers/demo%5Calbum.svg',
  ])('небезопасный путь %s - 404 и ничего не читается за пределами бакета', async (url) => {
    const res = await request(app).get(url);
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('NOT_FOUND');
  });

  it('обложки не требуют входа, аудио из бакета audio через covers недоступно', async () => {
    const res = await request(app).get('/media/covers/demo/t1.mp3');
    expect(res.status).toBe(404);
  });
});
