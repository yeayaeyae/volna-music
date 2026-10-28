import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { lyricsDtoSchema, parseLrc } from '@volna/shared';
import { Artist, sequelize } from '../src/models/index.js';
import { buildDemoCatalog } from '../src/media/demo/catalog-data.js';
import { DEMO_LYRICS, buildDemoLrc } from '../src/media/demo/lyrics-data.js';
import { makeApp } from './setup/auth-helpers.js';
import { makeAlbum, makeArtist, makeTrack } from './setup/catalog-factories.js';
import { truncateAll } from './setup/helpers.js';

const app = makeApp();
const get = (id: number | string) => request(app).get(`/api/tracks/${id}/lyrics`);

async function addLyrics(
  trackId: number,
  raw: string,
  extra: { format?: string; source?: string; language?: string | null } = {},
) {
  await sequelize.query(
    `INSERT INTO track_lyrics (track_id, format, raw, source, language, created_at, updated_at)
     VALUES (:trackId, :format, :raw, :source, :language, now(), now())`,
    {
      replacements: {
        trackId,
        raw,
        format: extra.format ?? 'lrc',
        source: extra.source ?? 'manual',
        language: extra.language === undefined ? 'ru' : extra.language,
      },
    },
  );
}

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('GET /api/tracks/:id/lyrics', () => {
  it('200: готовая структура для гостя, Cache-Control 300', async () => {
    const track = await makeTrack();
    await addLyrics(
      track.id,
      '[ti:x]\n[00:01.00]<00:01.00>Привет <00:01.50>мир\n[00:03.00]вторая\n[00:05.00]',
    );
    const res = await get(track.id);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.body.meta).toBeUndefined();
    expect(res.body.data).toEqual({
      format: 'lrc',
      source: 'manual',
      language: 'ru',
      lines: [
        {
          startMs: 1000,
          endMs: 3000,
          text: 'Привет мир',
          words: [
            { startMs: 1000, text: 'Привет ' },
            { startMs: 1500, text: 'мир' },
          ],
        },
        { startMs: 3000, endMs: 5000, text: 'вторая' },
        { startMs: 5000, endMs: null, text: '' },
      ],
    });
    expect(lyricsDtoSchema.safeParse(res.body.data).success).toBe(true);
  });

  it('plain: format plain, без language, если он не задан', async () => {
    const track = await makeTrack();
    await addLyrics(track.id, 'один\nдва\n\nтри', {
      format: 'plain',
      source: 'jamendo',
      language: null,
    });
    const res = await get(track.id);
    expect(res.status).toBe(200);
    expect(res.body.data.format).toBe('plain');
    expect(res.body.data.source).toBe('jamendo');
    expect('language' in res.body.data).toBe(false);
    expect(res.body.data.lines.map((l: { text: string }) => l.text)).toEqual([
      'один',
      'два',
      '',
      'три',
    ]);
  });

  it('формат lrc без таймкодов в тексте отдаётся как plain', async () => {
    const track = await makeTrack();
    await addLyrics(track.id, 'без времени');
    expect((await get(track.id)).body.data.format).toBe('plain');
  });

  it('404 у трека без текста, у несуществующего и у текста без непустых строк', async () => {
    const track = await makeTrack();
    for (const res of [await get(track.id), await get(999999)]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(res.headers['cache-control']).toBeUndefined();
    }
    const empty = await makeTrack();
    await addLyrics(empty.id, '[00:01.00]\n[ar:x]');
    expect((await get(empty.id)).status).toBe(404);
  });

  it('404 у невидимого трека: не published, удалённый артист', async () => {
    const pending = await makeTrack({ status: 'pending_moderation' });
    await addLyrics(pending.id, '[00:01.00]secret');
    const rejected = await makeTrack({ status: 'rejected' });
    await addLyrics(rejected.id, '[00:01.00]secret');
    const artist = await makeArtist();
    const gone = await makeTrack({ artist });
    await addLyrics(gone.id, '[00:01.00]secret');
    await Artist.destroy({ where: { id: artist.id } });
    for (const id of [pending.id, rejected.id, gone.id]) {
      const res = await get(id);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    const visible = await makeTrack({ album: await makeAlbum(await makeArtist()) });
    await addLyrics(visible.id, '[00:01.00]open');
    expect((await get(visible.id)).status).toBe(200);
  });

  it('400 на плохой id', async () => {
    for (const id of ['abc', '0', '-1', '1.5']) {
      const res = await get(id);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('удаление трека каскадно удаляет текст', async () => {
    const track = await makeTrack();
    await addLyrics(track.id, '[00:01.00]x');
    await track.destroy();
    const [rows] = await sequelize.query('SELECT 1 FROM track_lyrics');
    expect(rows).toHaveLength(0);
  });

  it('БД не принимает пустой текст, чужой формат, источник и текст больше 64 КБ', async () => {
    const track = await makeTrack();
    await expect(addLyrics(track.id, '   ')).rejects.toThrow();
    await expect(addLyrics(track.id, 'x', { format: 'srt' })).rejects.toThrow();
    await expect(addLyrics(track.id, 'x', { source: 'web' })).rejects.toThrow();
    await expect(addLyrics(track.id, 'я'.repeat(40_000))).rejects.toThrow();
  });
});

describe('демо-тексты', () => {
  it('12 треков, 6 с пословной разметкой, времена внутри длительности трека', () => {
    const tracks = buildDemoCatalog().flatMap((a) => a.albums.flatMap((al) => al.tracks));
    const withLyrics = tracks.filter((t) => t.lyrics);
    expect(withLyrics).toHaveLength(12);
    expect(Object.keys(DEMO_LYRICS)).toHaveLength(12);
    expect(withLyrics.filter((t) => t.lyrics!.words)).toHaveLength(6);
    for (const t of withLyrics) {
      const parsed = parseLrc(t.lyrics!.raw);
      expect(parsed.format).toBe('lrc');
      expect(parsed.lines.filter((l) => l.text !== '').length).toBeGreaterThanOrEqual(8);
      const last = parsed.lines[parsed.lines.length - 1]!;
      expect(last.startMs).toBeLessThanOrEqual(t.durationSec * 1000);
      expect(parsed.lines[0]!.startMs).toBeGreaterThan(0);
      expect(parsed.lines.some((l) => l.words) === t.lyrics!.words).toBe(true);
      for (const l of parsed.lines) {
        if (l.words) expect(l.words.map((w) => w.text).join('')).toBe(l.text);
      }
    }
  });

  it('buildDemoLrc детерминирован', () => {
    const def = Object.values(DEMO_LYRICS)[0]!;
    expect(buildDemoLrc(def, 't', 'a', 40)).toBe(buildDemoLrc(def, 't', 'a', 40));
  });
});
