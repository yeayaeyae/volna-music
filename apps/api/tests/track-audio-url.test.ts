import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { QueryTypes } from 'sequelize';
import { Track, sequelize } from '../src/models/index.js';
import { truncateAll } from './setup/helpers.js';
import { createMigrator } from './setup/migrator.js';
import { createTrack } from './setup/media-helpers.js';

beforeEach(async () => {
  await truncateAll(sequelize);
});

afterAll(async () => {
  await sequelize.close();
});

describe('миграция 20261027000001-track-audio-url', () => {
  it('опубликованный трек допускается с audio_key или audio_url, но не без обоих', async () => {
    const byKey = await createTrack({ audioKey: 'a/1.mp3' });
    const byUrl = await createTrack({ audioKey: null, audioUrl: 'https://example.com/a.mp3' });
    expect(byKey.status).toBe('published');
    expect(byUrl.audioUrl).toBe('https://example.com/a.mp3');

    await expect(createTrack({ audioKey: null, audioUrl: null })).rejects.toThrow(
      /tracks_published_audio_check/,
    );
    // не опубликованному (processing) аудио не нужно
    await expect(createTrack({ status: 'processing', audioKey: null })).resolves.toBeDefined();
  });

  it('down возвращает старое ограничение (треки только с audio_url снимаются с публикации), up накатывает снова', async () => {
    const byUrl = await createTrack({ audioKey: null, audioUrl: 'https://example.com/a.mp3' });
    const byKey = await createTrack({ audioKey: 'a/1.mp3' });

    const migrator = createMigrator(sequelize);
    try {
      // новее этой миграции есть 20261027000002-listen-sources: снимаем её, затем проверяем нашу
      await migrator.down({ to: '20261027000002-listen-sources.cjs' });
      const reverted = await migrator.down();
      expect(reverted.map((m) => m.name)).toEqual(['20261027000001-track-audio-url.cjs']);
      const columns = await sequelize.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'tracks' AND column_name = 'audio_url'`,
        { type: QueryTypes.SELECT },
      );
      expect(columns).toHaveLength(0);

      const rows = await sequelize.query<{
        id: number;
        status: string;
        reject_reason: string | null;
      }>(`SELECT id, status, reject_reason FROM tracks ORDER BY id`, { type: QueryTypes.SELECT });
      expect(rows.find((r) => r.id === byUrl.id)).toMatchObject({ status: 'rejected' });
      expect(rows.find((r) => r.id === byUrl.id)?.reject_reason).toContain('audio_url');
      expect(rows.find((r) => r.id === byKey.id)).toMatchObject({ status: 'published' });
    } finally {
      await migrator.up();
    }
    expect((await Track.findByPk(byKey.id))?.audioUrl).toBeNull();
  });
});
