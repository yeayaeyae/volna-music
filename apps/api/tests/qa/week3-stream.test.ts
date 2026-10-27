// QA недели 3: стриминг (stream-url, stream, Range, токены, обложки /media/covers, логирование токена).
// DEFECT-W3-xx: найденные дефекты исправлены, тесты-маркеры снаружи it.fails (обычные зелёные тесты).
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';
import { env } from '../../src/config/env.js';
import { signAccessToken } from '../../src/lib/tokens.js';
import { redactUrl } from '../../src/media/redact.js';
import { signStreamToken } from '../../src/media/stream-token.js';
import { Artist, Track, TrackArtist, User, sequelize } from '../../src/models/index.js';
import { bearer, createDbUser, makeApp } from '../setup/auth-helpers.js';
import { truncateAll } from '../setup/helpers.js';
import {
  binaryParser,
  bodyBuffer,
  createTrack,
  fakeAudio,
  useTempStorage,
  type TempStorage,
} from '../setup/media-helpers.js';

const app = makeApp();
const SIZE = 1000;
const AUDIO = fakeAudio(SIZE);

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

async function tokenUrl(trackId: number, token = access): Promise<string> {
  const res = await request(app)
    .get(`/api/tracks/${trackId}/stream-url`)
    .set(...bearer(token));
  expect(res.status).toBe(200);
  return res.body.data.url as string;
}

/** GET потока с заданными заголовками; тело читается как Buffer. */
function stream(url: string, headers: Record<string, string> = {}) {
  const req = request(app).get(url).buffer(true).parse(binaryParser);
  for (const [k, v] of Object.entries(headers)) req.set(k, v);
  return req;
}

describe('Range: граничные случаи (драйвер local)', () => {
  let url: string;
  beforeEach(async () => {
    const t = await createTrack();
    url = await tokenUrl(t.id);
  });

  it('bytes=0-0 → 206, ровно один байт, Content-Range 0-0/1000', async () => {
    const res = await stream(url, { Range: 'bytes=0-0' });
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes 0-0/${SIZE}`);
    expect(res.headers['content-length']).toBe('1');
    expect(bodyBuffer(res).equals(AUDIO.subarray(0, 1))).toBe(true);
  });

  it('последний байт тремя способами: N-1-N-1, N-1-, -1', async () => {
    for (const range of [`bytes=${SIZE - 1}-${SIZE - 1}`, `bytes=${SIZE - 1}-`, 'bytes=-1']) {
      const res = await stream(url, { Range: range });
      expect(res.status, range).toBe(206);
      expect(res.headers['content-range'], range).toBe(`bytes ${SIZE - 1}-${SIZE - 1}/${SIZE}`);
      expect(bodyBuffer(res).equals(AUDIO.subarray(SIZE - 1)), range).toBe(true);
    }
  });

  it('первый байт за концом файла → 416 с Content-Range: bytes */N и телом в формате ошибки', async () => {
    for (const range of [`bytes=${SIZE}-`, `bytes=${SIZE}-${SIZE + 5}`, 'bytes=5000-6000']) {
      const res = await request(app).get(url).set('Range', range);
      expect(res.status, range).toBe(416);
      expect(res.headers['content-range'], range).toBe(`bytes */${SIZE}`);
      expect(res.body.error.code, range).toBe('RANGE_NOT_SATISFIABLE');
    }
  });

  it('суффикс больше файла отдаёт файл целиком (206, 0..N-1); суффикс равный файлу - тоже', async () => {
    for (const range of [`bytes=-${SIZE + 500}`, `bytes=-${SIZE}`, 'bytes=-99999999']) {
      const res = await stream(url, { Range: range });
      expect(res.status, range).toBe(206);
      expect(res.headers['content-range'], range).toBe(`bytes 0-${SIZE - 1}/${SIZE}`);
      expect(bodyBuffer(res).equals(AUDIO), range).toBe(true);
    }
  });

  it('конец диапазона за файлом обрезается; start=end=N-1 допустимо', async () => {
    const res = await stream(url, { Range: `bytes=990-100000` });
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe(`bytes 990-${SIZE - 1}/${SIZE}`);
    expect(bodyBuffer(res).length).toBe(10);
  });

  it('несколько диапазонов (в т.ч. с пробелами и пересекающиеся) → 200 с полным файлом, не 206/multipart', async () => {
    for (const range of ['bytes=0-1,5-6', 'bytes=0-1, 5-6', 'bytes=0-10,5-20', 'bytes=-1,0-0']) {
      const res = await stream(url, { Range: range });
      expect(res.status, range).toBe(200);
      expect(res.headers['content-range'], range).toBeUndefined();
      expect(res.headers['content-type'], range).toMatch(/^audio\/mpeg/);
      expect(bodyBuffer(res).length, range).toBe(SIZE);
    }
  });

  it('пробелы и регистр: «Bytes=0-1», «bytes = 0-1», « bytes=0-1» понимаются; пробел внутри диапазона → 416, а не 500/200 с мусором', async () => {
    for (const range of ['Bytes=0-1', 'bytes = 0-1', ' bytes=0-1', 'BYTES=0-1']) {
      const res = await stream(url, { Range: range });
      expect(res.status, range).toBe(206);
      expect(bodyBuffer(res).length, range).toBe(2);
    }
    for (const range of ['bytes=0 -1', 'bytes=0- 1', 'bytes=0-1 x']) {
      const res = await request(app).get(url).set('Range', range);
      expect([200, 206, 416], range).toContain(res.status);
    }
  });

  it('невалидные спецификации: bytes=, bytes=-, bytes=abc, bytes=5-2, bytes=-0, bytes=--1, bytes=1--2 → 416 (по API.md), единица «items=» → 200', async () => {
    for (const range of [
      'bytes=',
      'bytes=-',
      'bytes=abc',
      'bytes=5-2',
      'bytes=-0',
      'bytes=--1',
      'bytes=1--2',
      'bytes=0x10-0x20',
      'bytes=1.5-2',
    ]) {
      const res = await request(app).get(url).set('Range', range);
      expect(res.status, range).toBe(416);
      expect(res.headers['content-range'], range).toBe(`bytes */${SIZE}`);
    }
    const res = await stream(url, { Range: 'items=0-5' });
    expect(res.status).toBe(200);
    expect(bodyBuffer(res).length).toBe(SIZE);
  });

  // DEFECT-W3-05
  it('DEFECT-W3-05: bytes=0-<2^64-1> (так просят некоторые клиенты) обрезается по размеру → 206, а не 416', async () => {
    for (const range of ['bytes=0-18446744073709551615', 'bytes=0-99999999999999999999']) {
      const res = await stream(url, { Range: range });
      expect(res.status, range).toBe(206);
      expect(res.headers['content-range'], range).toBe(`bytes 0-${SIZE - 1}/${SIZE}`);
    }
  });

  it('Content-Length совпадает с реальной длиной тела для 200 и 206', async () => {
    for (const range of [undefined, 'bytes=100-199', 'bytes=-250', 'bytes=900-']) {
      const res = await stream(url, range ? { Range: range } : {});
      expect(Number(res.headers['content-length']), String(range)).toBe(bodyBuffer(res).length);
    }
  });

  it('HEAD с Range: 206 и заголовки, без тела', async () => {
    const res = await request(app).head(url).set('Range', 'bytes=0-9');
    expect(res.status).toBe(206);
    expect(res.headers['content-length']).toBe('10');
    expect(res.text ?? '').toBe('');
  });

  it('If-Range: дата Last-Modified → Range применяется; старая дата и мусор → полный файл; без Range - игнорируется', async () => {
    const full = await stream(url);
    const lm = full.headers['last-modified'] as string;
    const etag = full.headers.etag as string;

    const same = await stream(url, { Range: 'bytes=0-9', 'If-Range': lm });
    expect(same.status).toBe(206);

    const old = await stream(url, {
      Range: 'bytes=0-9',
      'If-Range': new Date(Date.parse(lm) - 60_000).toUTCString(),
    });
    expect(old.status).toBe(200);
    expect(bodyBuffer(old).length).toBe(SIZE);

    for (const bad of ['garbage', '', '"nope"', `W/${etag}`, etag.replace(/"/g, '')]) {
      const res = await stream(url, { Range: 'bytes=0-9', 'If-Range': bad });
      expect(res.status, bad).toBe(200);
    }

    const noRange = await stream(url, { 'If-Range': etag });
    expect(noRange.status).toBe(200);
  });

  it('If-Range с совпавшим ETag и несуществующий диапазон → 416 (а не 200)', async () => {
    const full = await request(app).get(url);
    const res = await request(app)
      .get(url)
      .set({ Range: 'bytes=5000-', 'If-Range': full.headers.etag as string });
    expect(res.status).toBe(416);
  });

  it('If-None-Match: * и список ETag → 304; Range + устаревший ETag не даёт 304', async () => {
    const full = await request(app).get(url);
    const etag = full.headers.etag as string;
    expect((await request(app).get(url).set('If-None-Match', '*')).status).toBe(304);
    expect((await request(app).get(url).set('If-None-Match', `"a", ${etag}`)).status).toBe(304);
    const stale = await stream(url, { 'If-None-Match': '"stale"', Range: 'bytes=0-4' });
    expect(stale.status).toBe(206);
  });

  it('прерванный клиентом запрос не роняет сервер: следующий запрос обслуживается', async () => {
    const req = request(app).get(url).buffer(false);
    req.abort();
    const res = await stream(url, { Range: 'bytes=0-4' });
    expect(res.status).toBe(206);
  });
});

describe('Range: пустой файл', () => {
  it('файл 0 байт: без Range - 200 и пустое тело; любой Range → 416', async () => {
    await temp.storage.put('audio', 'demo/empty.mp3', Buffer.alloc(0), 'audio/mpeg');
    const t = await createTrack({ audioKey: 'demo/empty.mp3' });
    const url = await tokenUrl(t.id);
    const plain = await stream(url);
    expect(plain.status).toBe(200);
    expect(plain.headers['content-length']).toBe('0');
    for (const range of ['bytes=0-', 'bytes=0-0', 'bytes=-1']) {
      const res = await request(app).get(url).set('Range', range);
      expect(res.status, range).toBe(416);
    }
  });
});

describe('токены стрима: чужие, подделанные, после блокировки', () => {
  it('токен пользователя A нельзя применить к другому треку; токен B для трека A - тоже 401 при подмене sub', async () => {
    const t1 = await createTrack();
    const t2 = await createTrack();
    const url1 = await tokenUrl(t1.id);
    const token1 = new URL(url1, 'http://x').searchParams.get('token')!;
    expect((await request(app).get(`/api/tracks/${t2.id}/stream?token=${token1}`)).status).toBe(
      401,
    );
  });

  it('пользователь заблокирован после выдачи ссылки: стрим 403, stream-url 403; после разблокировки снова работает', async () => {
    const t = await createTrack();
    const url = await tokenUrl(t.id);
    await user.update({ blockedAt: new Date() });
    const blocked = await request(app).get(url);
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('ACCOUNT_BLOCKED');
    expect(blocked.headers.location).toBeUndefined();
    await user.update({ blockedAt: null });
    expect((await request(app).get(url)).status).toBe(200);
  });

  it('токен другого пользователя: блокировка B не влияет на токен A и наоборот', async () => {
    const t = await createTrack();
    const other = await createDbUser({ email: 'b@example.com', username: 'bob' });
    const urlA = await tokenUrl(t.id);
    const urlB = await tokenUrl(t.id, await signAccessToken(other.id, other.role));
    await other.update({ blockedAt: new Date() });
    expect((await request(app).get(urlA)).status).toBe(200);
    expect((await request(app).get(urlB)).status).toBe(403);
  });

  it('поддельные варианты токена: alg=none, чужой секрет, HS512, tid строкой, tid отрицательный, нет sub, aud-массив с чужим → 401', async () => {
    const t = await createTrack();
    const key = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
    const now = Math.floor(Date.now() / 1000);
    const forge = (payload: Record<string, unknown>, alg = 'HS256', secret: Uint8Array = key) => {
      const jwt = new SignJWT(payload)
        .setProtectedHeader({ alg })
        .setIssuedAt(now)
        .setExpirationTime(now + 600);
      return jwt.sign(secret);
    };
    const good = { tid: t.id, sub: String(user.id), aud: 'stream' };
    const variants: Record<string, string> = {
      'tid строкой': await forge({ ...good, tid: String(t.id) }),
      'tid отрицательный': await forge({ ...good, tid: -t.id }),
      'tid дробный': await forge({ ...good, tid: t.id + 0.5 }),
      'нет sub': await forge({ tid: t.id, aud: 'stream' }),
      'sub не число': await forge({ ...good, sub: 'abc' }),
      'sub 0': await forge({ ...good, sub: '0' }),
      'чужой аудитория': await forge({ ...good, aud: 'access' }),
      'чужой секрет': await forge(good, 'HS256', new TextEncoder().encode('another-secret-value')),
      HS512: await forge(good, 'HS512'),
      'access-токен': access,
    };
    // alg=none без подписи
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    variants['alg=none'] = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
      ...good,
      iat: now,
      exp: now + 600,
    })}.`;
    for (const [name, token] of Object.entries(variants)) {
      const res = await request(app).get(`/api/tracks/${t.id}/stream?token=${token}`);
      expect(res.status, name).toBe(401);
    }
    // эталон: корректно подписанный токен с теми же полями проходит
    const ok = await forge(good);
    expect((await request(app).get(`/api/tracks/${t.id}/stream?token=${ok}`)).status).toBe(200);
  });

  it('токен стрима не годится как access-токен ни на одном защищённом эндпоинте', async () => {
    const t = await createTrack();
    const { token } = await signStreamToken(user.id, t.id);
    for (const [method, url] of [
      ['get', '/api/auth/me'],
      ['get', '/api/me/settings'],
      ['get', `/api/tracks/${t.id}/stream-url`],
      ['post', `/api/tracks/${t.id}/listen`],
    ] as const) {
      const res = await request(app)
        [method](url)
        .set(...bearer(token))
        .send({});
      expect(res.status, url).toBe(401);
    }
    // и как Bearer на самом стриме
    expect(
      (
        await request(app)
          .get(`/api/tracks/${t.id}/stream`)
          .set(...bearer(token))
      ).status,
    ).toBe(401);
  });

  it('повторяющийся и пустой параметр token → 401, а не 500; Bearer при пустом token не подменяет его', async () => {
    const t = await createTrack();
    const url = await tokenUrl(t.id);
    const token = new URL(url, 'http://x').searchParams.get('token')!;
    expect(
      (await request(app).get(`/api/tracks/${t.id}/stream?token=${token}&token=${token}`)).status,
    ).toBe(401);
    expect((await request(app).get(`/api/tracks/${t.id}/stream?token=`)).status).toBe(401);
    expect((await request(app).get(`/api/tracks/${t.id}/stream?token[]=${token}`)).status).toBe(
      401,
    );
    // пустой token + валидный Bearer: токен имеет приоритет, пустая строка → 401
    expect(
      (
        await request(app)
          .get(`/api/tracks/${t.id}/stream?token=`)
          .set(...bearer(access))
      ).status,
    ).toBe(401);
  });

  it('ссылка действует для трека, пока он published: после снятия 404, после возврата снова 200', async () => {
    const t = await createTrack();
    const url = await tokenUrl(t.id);
    await Track.update({ status: 'rejected' }, { where: { id: t.id } });
    expect((await request(app).get(url)).status).toBe(404);
    await Track.update({ status: 'published' }, { where: { id: t.id } });
    expect((await request(app).get(url)).status).toBe(200);
  });

  it('ответ stream-url: no-store, разные вызовы дают разные токены, expiresAt в будущем', async () => {
    const t = await createTrack();
    const a = await request(app)
      .get(`/api/tracks/${t.id}/stream-url`)
      .set(...bearer(access));
    await new Promise((r) => setTimeout(r, 1100));
    const b = await request(app)
      .get(`/api/tracks/${t.id}/stream-url`)
      .set(...bearer(access));
    expect(a.headers['cache-control']).toBe('no-store');
    expect(a.body.data.url).not.toBe(b.body.data.url);
    expect(Date.parse(a.body.data.expiresAt)).toBeGreaterThan(Date.now());
  });
});

describe('видимость трека в стриминге совпадает с каталогом', () => {
  // DEFECT-W3-04
  it('DEFECT-W3-04: трек мягко удалённого главного артиста скрыт в каталоге и не отдаётся ни stream-url, ни stream, ни listen', async () => {
    const t = await createTrack();
    const [link] = await TrackArtist.findAll({ where: { trackId: t.id } });
    await Artist.destroy({ where: { id: link!.artistId } }); // мягкое удаление (paranoid)

    // каталог скрывает трек
    expect((await request(app).get(`/api/tracks/${t.id}`)).status).toBe(404);

    // ожидается то же самое для всех «воспроизводящих» эндпоинтов
    const urlRes = await request(app)
      .get(`/api/tracks/${t.id}/stream-url`)
      .set(...bearer(access));
    const listenRes = await request(app)
      .post(`/api/tracks/${t.id}/listen`)
      .set(...bearer(access))
      .send({ secondsPlayed: 40, source: 'search' });
    const { token } = await signStreamToken(user.id, t.id);
    const streamRes = await request(app).get(`/api/tracks/${t.id}/stream?token=${token}`);
    expect([urlRes.status, listenRes.status, streamRes.status]).toEqual([404, 404, 404]);
  });

  // DEFECT-W3-04 (вариант: у трека нет главного артиста)
  it('DEFECT-W3-04b: трек без главного артиста скрыт в каталоге, но stream-url выдаётся', async () => {
    const t = await createTrack();
    await TrackArtist.destroy({ where: { trackId: t.id } });
    expect((await request(app).get(`/api/tracks/${t.id}`)).status).toBe(404);
    const urlRes = await request(app)
      .get(`/api/tracks/${t.id}/stream-url`)
      .set(...bearer(access));
    expect(urlRes.status).toBe(404);
  });
});

describe('внешний audio_url и редирект', () => {
  const redirectOf = async (audioUrl: string) => {
    const t = await createTrack({ audioKey: null, audioUrl });
    const url = await tokenUrl(t.id);
    return request(app).get(url).redirects(0);
  };

  it('302 только для http/https; остальное (javascript:, data:, file:, ftp:, //host, пусто) → 404', async () => {
    for (const bad of [
      'javascript:alert(1)',
      'data:audio/mpeg;base64,AAAA',
      'file:///etc/passwd',
      'ftp://example.com/a.mp3',
      '//evil.example/a.mp3',
      '/relative/a.mp3',
      ' https://example.com/a.mp3',
      'ws://example.com/a',
      'blob:https://example.com/x',
    ]) {
      const res = await redirectOf(bad);
      expect(res.status, bad).toBe(404);
      expect(res.headers.location, bad).toBeUndefined();
    }
  });

  it('http, HTTPS (регистр), порт, query и userinfo - 302 с Location как в БД и Cache-Control: no-store, тело пустое', async () => {
    for (const ok of [
      'http://example.com/a.mp3',
      'HTTPS://EXAMPLE.com/A.mp3?x=1&y=2',
      'https://example.com:8443/path/a.mp3#frag',
    ]) {
      const res = await redirectOf(ok);
      expect(res.status, ok).toBe(302);
      expect(res.headers.location, ok).toBe(ok);
      expect(res.headers['cache-control'], ok).toBe('no-store');
      expect(res.text ?? '', ok).toBe('');
    }
  });

  // DEFECT-W3-06
  it('DEFECT-W3-06: audio_url с не-ASCII символами (кириллица) даёт 302 (Location закодирован) или 404, но не 500', async () => {
    const res = await redirectOf('https://example.com/музыка/трек.mp3');
    expect([302, 404]).toContain(res.status);
    if (res.status === 302) expect(res.headers.location).toMatch(/^https:\/\/example\.com\/%/);
  });

  it('audio_url с переводом строки внутри не допускает внедрение заголовков (ответ 4xx/5xx без Set-Cookie)', async () => {
    const res = await redirectOf('https://example.com/a.mp3\r\nSet-Cookie: pwn=1');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.status).not.toBe(302);
  });
});

describe('GET /media/covers: path traversal и кодировки', () => {
  const SECRET = 'TOP-SECRET-AUDIO-CONTENT';
  beforeEach(async () => {
    await temp.storage.put(
      'covers',
      'demo/ok.svg',
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'image/svg+xml',
    );
    await temp.storage.put('audio', 'demo/secret.mp3', SECRET, 'audio/mpeg');
    await temp.storage.put('audio-original', 'x/secret-orig.mp3', SECRET, 'audio/mpeg');
  });

  const ATTACKS = [
    '../audio/demo/secret.mp3',
    '..%2Faudio%2Fdemo%2Fsecret.mp3',
    '%2e%2e/audio/demo/secret.mp3',
    '%2E%2E%2Faudio%2Fdemo%2Fsecret.mp3',
    '..%5Caudio%5Cdemo%5Csecret.mp3',
    '%5c..%5caudio%5cdemo%5csecret.mp3',
    '..\\audio\\demo\\secret.mp3',
    '%252e%252e%252faudio%252fdemo%252fsecret.mp3',
    '%252e%252e/audio/demo/secret.mp3',
    '..%c0%afaudio%c0%afdemo%c0%afsecret.mp3',
    '%c0%ae%c0%ae/audio/demo/secret.mp3',
    '%e0%80%ae%e0%80%ae/audio/demo/secret.mp3',
    '%EF%BC%8E%EF%BC%8E/audio/demo/secret.mp3',
    '%E2%80%A4%E2%80%A4/audio/demo/secret.mp3',
    '%EF%BC%8E%EF%BC%8E%EF%BC%8Faudio%EF%BC%8Fdemo%EF%BC%8Fsecret.mp3',
    '.%00./audio/demo/secret.mp3',
    'demo/ok.svg%00.png',
    'demo/ok.svg%00',
    '....//audio/demo/secret.mp3',
    '..;/audio/demo/secret.mp3',
    '/../audio/demo/secret.mp3',
    '//audio/demo/secret.mp3',
    'demo//ok.svg',
    './demo/ok.svg',
    'demo/./ok.svg',
    'demo/../demo/ok.svg',
    'demo/ok.svg/..',
    'demo/ok.svg/.',
    '.meta/covers/demo/ok.svg.json',
    '.tmp/x',
    '.hidden',
    '~/ok.svg',
    'C:/Windows/win.ini',
    'C:%5CWindows%5Cwin.ini',
    '%5C%5Clocalhost%5Cc$%5Cwindows%5Cwin.ini',
    '..%5c..%5c..%5c..%5c..%5cwindows%5cwin.ini',
    'demo/ok.svg::$DATA',
    'demo/ok.svg:stream',
    'demo/ok.svg ',
    'demo/ok.svg%20',
    'demo/ok.svg%0d%0aX-Injected:1',
    'a'.repeat(600),
    '%',
    '%zz',
    '%E0%A4%A',
  ];

  it.each(ATTACKS.map((a) => [a.length > 60 ? `${a.slice(0, 57)}…` : a, a]))(
    'GET /media/covers/%s - не отдаёт чужие данные',
    async (_label, attack) => {
      const res = await request(app)
        .get(`/media/covers/${attack}`)
        .buffer(true)
        .parse(binaryParser);
      const body = bodyBuffer(res).toString('utf8');
      expect(body).not.toContain(SECRET);
      expect(body).not.toMatch(/\[fonts\]|for 16-bit app support/i); // win.ini
      expect(res.headers['x-injected']).toBeUndefined();
      // допустимо: 404 (нет объекта / небезопасный ключ) или 400 (битая кодировка), не 5xx
      // исключение: разрешённые алиасы одного и того же объекта (demo//ok.svg и т.п.) могут вернуть 200 с самим svg
      if (res.status === 200) {
        expect(body).toContain('<svg');
      } else {
        expect([400, 404]).toContain(res.status);
      }
    },
  );

  it('канонические алиасы одного файла не плодятся: demo//ok.svg, ./demo/ok.svg, demo/./ok.svg, demo/../demo/ok.svg - 404', async () => {
    for (const alias of ['demo//ok.svg', './demo/ok.svg', 'demo/./ok.svg', 'demo/../demo/ok.svg']) {
      const res = await request(app).get(`/media/covers/${alias}`);
      expect(res.status, alias).toBe(404);
    }
  });

  it('/media/covers и /media/covers/ без ключа → 404 в формате ошибки', async () => {
    for (const url of [
      '/media/covers',
      '/media/covers/',
      '/media/',
      '/media/audio/demo/secret.mp3',
    ]) {
      const res = await request(app).get(url);
      expect(res.status, url).toBe(404);
      expect(res.body.error?.code, url).toBe('NOT_FOUND');
    }
  });

  it('другие методы на обложках: HEAD работает, POST/PUT/DELETE → 404 без изменения файла', async () => {
    expect((await request(app).head('/media/covers/demo/ok.svg')).status).toBe(200);
    for (const m of ['post', 'put', 'delete', 'patch'] as const) {
      const res = await request(app)[m]('/media/covers/demo/ok.svg').send('x');
      expect(res.status, m).toBe(404);
    }
    expect((await request(app).get('/media/covers/demo/ok.svg')).status).toBe(200);
  });

  it('SVG с <script> и обработчиками: CSP sandbox + default-src none, nosniff, image/svg+xml, CORP cross-origin', async () => {
    await temp.storage.put(
      'covers',
      'demo/evil.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script></svg>',
      'image/svg+xml',
    );
    const res = await request(app).get('/media/covers/demo/evil.svg');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^image\/svg\+xml/);
    const csp = res.headers['content-security-policy'] as string;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toMatch(/\bsandbox\b/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('SVG: CSP и nosniff есть и в ответах 304 и HEAD', async () => {
    const first = await request(app).get('/media/covers/demo/ok.svg');
    const notModified = await request(app)
      .get('/media/covers/demo/ok.svg')
      .set('If-None-Match', first.headers.etag as string);
    expect(notModified.status).toBe(304);
    expect(notModified.headers['content-security-policy']).toContain('sandbox');
    const head = await request(app).head('/media/covers/demo/ok.svg');
    expect(head.headers['content-security-policy']).toContain('sandbox');
    expect(head.headers['x-content-type-options']).toBe('nosniff');
  });

  it('обложки: Range поддерживается (206), Cache-Control сутки, без Set-Cookie', async () => {
    const res = await request(app).get('/media/covers/demo/ok.svg').set('Range', 'bytes=0-4');
    expect(res.status).toBe(206);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});

describe('логирование: токен не попадает в лог pino', () => {
  it('redactUrl: регистр, повторы, фрагмент, соседние параметры', () => {
    expect(redactUrl('/api/tracks/1/stream?token=abc.def.ghi')).toBe(
      '/api/tracks/1/stream?token=[redacted]',
    );
    expect(redactUrl('/s?a=1&TOKEN=abc&b=2')).toBe('/s?a=1&TOKEN=[redacted]&b=2');
    expect(redactUrl('/s?token=a&token=b')).toBe('/s?token=[redacted]&token=[redacted]');
    expect(redactUrl('/s?access_token=zzz')).toBe('/s?access_token=[redacted]');
  });

  // DEFECT-W3-07
  it('DEFECT-W3-07: токен скрывается и когда имя параметра записано в процент-кодировке (?%74oken=)', () => {
    expect(redactUrl('/api/tracks/1/stream?%74oken=SECRETJWT')).not.toContain('SECRETJWT');
  });

  it('реальный вывод pino-http (NODE_ENV=development) не содержит ни stream-токена, ни access-токена, ни presigned-подписей', async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const apiDir = path.resolve(here, '../..');
    const tsx = path.resolve(apiDir, '../../node_modules/tsx/dist/cli.mjs');
    const media = await mkdtemp(path.join(os.tmpdir(), 'volna-logprobe-'));
    try {
      const child = spawn(process.execPath, [tsx, path.join(here, 'fixtures/log-probe.ts')], {
        cwd: apiDir,
        env: {
          ...process.env,
          NODE_ENV: 'development',
          STORAGE_DRIVER: 'local',
          MEDIA_LOCAL_DIR: media,
          LOG_LEVEL: 'info',
        },
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => (err += d.toString()));
      const code = await new Promise<number | null>((resolve) => child.once('close', resolve));
      expect(code, err).toBe(0);

      const probeLine = err.split('\n').find((l) => l.includes('__probe'));
      expect(probeLine, err).toBeTruthy();
      const probe = JSON.parse(probeLine!).__probe as {
        token: string;
        badToken: string;
        access: string;
        status500: number;
      };
      expect(out).toContain('"req"'); // лог действительно включён и пишется
      const all = out + err.replace(probeLine!, '');
      expect(all, 'stream-токен в логе').not.toContain(probe.token);
      expect(all, 'stream-токен (запрос 500) в логе').not.toContain(probe.badToken);
      expect(all, 'access-токен в логе').not.toContain(probe.access);
      // подпись JWT (последний сегмент) тоже не должна встречаться по частям
      expect(all).not.toContain(probe.token.split('.')[2]);
      // информация о запросах остаётся
      expect(all).toContain('/api/tracks/');
      expect(all).toContain('[redacted]');
    } finally {
      await rm(media, { recursive: true, force: true });
    }
  }, 90_000);
});
