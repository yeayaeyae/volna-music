// Вспомогательный процесс для week3-stream.test.ts: поднимает API с ВКЛЮЧЁННЫМ pino-http (NODE_ENV=development),
// делает запросы со стрим-токеном и печатает токены в stderr. Лог pino идёт в stdout - его проверяет тест.
import type { CreationAttributes } from 'sequelize';
import { LocalStorage } from '../../../src/media/storage-local.js';
import { setStorage } from '../../../src/media/storage.js';
import { signAccessToken } from '../../../src/lib/tokens.js';
import { Album, Artist, Track, User } from '../../../src/models/index.js';
import { sequelize } from '../../../src/models/index.js';
import { createApp } from '../../../src/app.js';
import { hashPassword } from '../../../src/lib/password.js';

async function main() {
  const storage = new LocalStorage(process.env.MEDIA_LOCAL_DIR!);
  await storage.init(['audio', 'covers']);
  await storage.put('audio', 'demo/p.mp3', Buffer.alloc(2048, 1), 'audio/mpeg');
  setStorage(storage);

  const user = await User.create({
    email: 'probe@example.com',
    passwordHash: await hashPassword('abcdef12'),
    yandexId: null,
    displayName: 'Probe',
    username: 'probe',
    avatarUrl: null,
    role: 'listener',
    blockedAt: null,
  });
  const artist = await Artist.create({
    userId: null,
    name: 'A',
    slug: 'probe-a',
    bio: null,
    avatarUrl: null,
    externalId: null,
  });
  const album = await Album.create({
    artistId: artist.id,
    title: 'Al',
    coverKey: null,
    releaseDate: null,
    externalId: null,
  });
  const mk = (over: Partial<CreationAttributes<Track>>) =>
    Track.create({
      albumId: album.id,
      title: 'T',
      durationSec: 60,
      trackNumber: 1,
      audioKey: 'demo/p.mp3',
      originalKey: null,
      audioUrl: null,
      status: 'published',
      rejectReason: null,
      externalId: null,
      license: null,
      attribution: null,
      playCount: 0,
      ...over,
    } as CreationAttributes<Track>);
  const good = await mk({});
  const bad = await mk({ audioKey: null, audioUrl: 'https://example.com/трек.mp3' });
  const { TrackArtist } = await import('../../../src/models/index.js');
  await TrackArtist.create({ trackId: good.id, artistId: artist.id, role: 'main' });
  await TrackArtist.create({ trackId: bad.id, artistId: artist.id, role: 'main' });

  const access = await signAccessToken(user.id, user.role);
  const app = createApp({ rateLimit: { authMax: 1000, refreshMax: 1000, windowMs: 60_000 } });
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const urlRes = await fetch(`${base}/api/tracks/${good.id}/stream-url`, {
    headers: { Authorization: `Bearer ${access}` },
  });
  const { data } = (await urlRes.json()) as { data: { url: string } };
  const token = new URL(data.url, base).searchParams.get('token')!;

  // 1) обычный запрос с Range, 2) токен в верхнем регистре имени, 3) токен чужого трека (401)
  await fetch(`${base}${data.url}`, { headers: { Range: 'bytes=0-9' } });
  await fetch(`${base}/api/tracks/${good.id}/stream?TOKEN=${token}&x=1`);
  await fetch(`${base}/api/tracks/${bad.id}/stream?token=${token}`);
  // 5) ошибка 500 (адрес с не-ASCII символами): в лог попадает запрос с токеном
  const badUrl = await fetch(`${base}/api/tracks/${bad.id}/stream-url`, {
    headers: { Authorization: `Bearer ${access}` },
  });
  const badData = (await badUrl.json()) as { data: { url: string } };
  const badToken = new URL(badData.data.url, base).searchParams.get('token')!;
  const r500 = await fetch(`${base}${badData.data.url}`, { redirect: 'manual' });

  console.error(
    JSON.stringify({
      __probe: { token, badToken, access, status500: r500.status, goodId: good.id },
    }),
  );
  await new Promise((r) => setTimeout(r, 300));
  server.close();
  await sequelize.close();
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error('PROBE_FAILED', e);
    process.exit(1);
  },
);
