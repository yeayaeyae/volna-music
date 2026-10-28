import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildDemoCatalog } from '../src/media/demo/catalog-data.js';
import { loadExtraCatalog, sniffImageType } from '../src/media/demo/extra.js';
import { renderDemoMp3, seedDemoCatalog } from '../src/media/demo/seed.js';
import { sequelize } from '../src/models/index.js';
import { makeApp } from './setup/auth-helpers.js';
import { truncateAll } from './setup/helpers.js';
import { useTempStorage, type TempStorage } from './setup/media-helpers.js';

const app = makeApp();
let temp: TempStorage;
let dir: string;

beforeEach(async () => {
  await truncateAll(sequelize);
  temp = await useTempStorage();
  dir = await mkdtemp(path.join(os.tmpdir(), 'volna-extra-'));
  await sequelize.query(
    `INSERT INTO genres (name, slug, created_at, updated_at) VALUES ('Хип-хоп','hip-hop',now(),now())`,
  );
});

afterEach(async () => {
  await temp.cleanup();
  await rm(dir, { recursive: true, force: true });
});

afterAll(async () => {
  await sequelize.close();
});

async function writeExtra(manifest: unknown) {
  const spec = buildDemoCatalog()[0]!.albums[0]!.tracks[0]!.spec;
  await writeFile(path.join(dir, 'a.mp3'), renderDemoMp3({ ...spec, durationSec: 5 }));
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
}

describe('личные треки (.demo-extra)', () => {
  it('нет манифеста - пустой каталог и одна строка в логе', async () => {
    const r = await loadExtraCatalog(dir);
    expect(r.catalog).toEqual([]);
    expect(r.notes).toHaveLength(1);
  });

  it('метаданные берутся из манифеста, длительность из файла; сид идемпотентен', async () => {
    await writeExtra([
      { file: 'a.mp3', artist: 'ego10sei', title: 'Больше не нужно' },
      { file: 'missing.mp3', artist: 'X', title: 'Y' },
      { file: '../evil.mp3', artist: 'X', title: 'Y' },
    ]);
    // путь в file запрещён: весь манифест отклоняется
    expect((await loadExtraCatalog(dir)).catalog).toEqual([]);

    await writeExtra([
      { file: 'a.mp3', artist: 'ego10sei', title: 'Больше не нужно' },
      { file: 'missing.mp3', artist: 'X', title: 'Y' },
    ]);
    const extra = await loadExtraCatalog(dir);
    expect(extra.notes.some((n) => n.includes('missing.mp3'))).toBe(true);
    expect(extra.catalog).toHaveLength(1);
    const track = extra.catalog[0]!.albums[0]!.tracks[0]!;
    expect(track.durationSec).toBeGreaterThanOrEqual(4);
    expect(track.durationSec).toBeLessThanOrEqual(6);

    for (let i = 0; i < 2; i += 1) {
      await seedDemoCatalog({ sequelize, storage: temp.storage, catalog: extra.catalog });
    }
    const rows = (await sequelize.query('SELECT count(*)::int AS n FROM tracks'))[0] as {
      n: number;
    }[];
    expect(rows[0]?.n).toBe(1);

    const res = await request(app).get('/api/tracks?sort=new');
    expect(res.body.data[0]).toMatchObject({ title: 'Больше не нужно' });
    expect(res.body.data[0].artists[0].name).toBe('ego10sei');
    expect((await request(app).get(`/api/tracks/${res.body.data[0].id}/lyrics`)).status).toBe(404);
  });

  it('определение типа картинки по сигнатуре', () => {
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImageType(Buffer.from('RIFF0000WEBPVP8 ', 'ascii'))).toBe('image/webp');
    expect(sniffImageType(Buffer.from('GIF89a', 'ascii'))).toBeUndefined();
  });

  it('обложка из манифеста важнее заглушки; файл не картинки не берётся, остаётся SVG', async () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);
    await writeExtra([{ file: 'a.mp3', artist: 'ego10sei', title: 'Больше не нужно', cover: 'c.jpg' }]);
    await writeFile(path.join(dir, 'c.jpg'), jpeg);
    let album = (await loadExtraCatalog(dir)).catalog[0]!.albums[0]!;
    expect(album.cover?.contentType).toBe('image/jpeg');
    expect(album.cover?.bytes.equals(jpeg)).toBe(true);
    expect(album.coverKey).toMatch(/\.jpg$/);

    await writeExtra([{ file: 'a.mp3', artist: 'ego10sei', title: 'Больше не нужно', cover: 'fake.jpg' }]);
    await writeFile(path.join(dir, 'fake.jpg'), Buffer.from('<svg/>', 'utf8'));
    const extra = await loadExtraCatalog(dir);
    album = extra.catalog[0]!.albums[0]!;
    expect(album.cover).toBeUndefined();
    expect(album.coverKey).toMatch(/\.svg$/);
    expect(extra.notes.some((n) => n.includes('fake.jpg'))).toBe(true);
  });

  it('путь в cover запрещён: манифест отклоняется целиком', async () => {
    await writeExtra([{ file: 'a.mp3', artist: 'X', title: 'Y', cover: '../c.jpg' }]);
    expect((await loadExtraCatalog(dir)).catalog).toEqual([]);
  });

  it('сид обновляет обложку существующих трека и альбома, когда в манифесте появился cover', async () => {
    const albumRows = async () =>
      (await sequelize.query('SELECT id, cover_key FROM albums'))[0] as { id: number; cover_key: string }[];

    await writeExtra([{ file: 'a.mp3', artist: 'ego10sei', title: 'Больше не нужно' }]);
    await seedDemoCatalog({ sequelize, storage: temp.storage, catalog: (await loadExtraCatalog(dir)).catalog });
    const first = await albumRows();
    expect(first).toHaveLength(1);
    expect(first[0]!.cover_key).toMatch(/\.svg$/);

    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 9)]);
    await writeFile(path.join(dir, 'c.jpg'), jpeg);
    await writeExtra([{ file: 'a.mp3', artist: 'ego10sei', title: 'Больше не нужно', cover: 'c.jpg' }]);
    const extra = await loadExtraCatalog(dir);
    for (let i = 0; i < 2; i += 1) {
      await seedDemoCatalog({ sequelize, storage: temp.storage, catalog: extra.catalog });
    }

    const after = await albumRows();
    expect(after).toHaveLength(1);
    expect(after[0]!.id).toBe(first[0]!.id);
    expect(after[0]!.cover_key).toMatch(/\.jpg$/);
    const stored = await temp.storage.get('covers', after[0]!.cover_key);
    expect(stored.contentType).toBe('image/jpeg');
    expect((await readStream(stored.stream)).equals(jpeg)).toBe(true);

    const tracks = (await sequelize.query('SELECT count(*)::int AS n FROM tracks'))[0] as { n: number }[];
    expect(tracks[0]?.n).toBe(1);
  });
});

async function readStream(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}
