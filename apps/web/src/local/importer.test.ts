import { beforeEach, describe, expect, it, vi } from 'vitest';

const put = vi.fn(async () => {});
vi.mock('./db', () => ({
  putTrackRecord: (...a: unknown[]) => put(...(a as [])),
  deleteTrackRecord: async () => {},
}));
vi.mock('./audioStorage', () => ({ saveAudio: async () => 'opfs', removeAudio: async () => {} }));
vi.mock('./dedupe', () => ({
  computeFingerprint: async (f: File) => `fp:${f.name}`,
  isDuplicate: (fp: string, known: Set<string>) => known.has(fp),
}));
vi.mock('./formats', async (orig) => ({
  ...(await orig<typeof import('./formats')>()),
  checkAudioFile: () => 'ok',
}));
vi.mock('./verify', () => ({
  sniffContainer: async () => 'mp3',
  extensionFor: () => 'mp3',
  verifyAudio: async () => ({ ok: true, durationSec: 10 }),
}));
const tagLyrics = vi.hoisted(() => ({ value: undefined as string | undefined }));
vi.mock('./metadata', () => ({
  readTrackInfo: async () => ({
    title: 'T',
    artist: 'A',
    album: '',
    durationSec: 10,
    ...(tagLyrics.value !== undefined && { lyrics: tagLyrics.value }),
  }),
}));

import { importFiles } from './importer';

const audio = (name: string) => new File(['x'], name, { type: 'audio/mpeg' });
const lrc = (name: string, text = '[00:01.00]Привет\n[00:03.00]Мир') => new File([text], name);

beforeEach(() => {
  put.mockClear();
  tagLyrics.value = undefined;
});

describe('импорт: .lrc рядом с аудио', () => {
  it('привязывает .lrc к треку по имени и хранит рядом', async () => {
    const report = await importFiles([audio('Song.mp3'), lrc('song.LRC')], {
      knownFingerprints: new Set(),
    });
    expect(report.added).toBe(1);
    expect(report.lyricsAttached).toBe(1);
    expect(report.unsupported).toEqual([]);
    const stored = (put.mock.calls[0] as unknown[])[2] as { raw: string; source: string };
    expect(stored.source).toBe('lrc');
    expect(stored.raw).toContain('Привет');
  });

  it('.lrc важнее тега файла; без .lrc берётся тег', async () => {
    tagLyrics.value = 'Из тега';
    await importFiles([audio('a.mp3'), lrc('a.lrc')], { knownFingerprints: new Set() });
    expect(((put.mock.calls[0] as unknown[])[2] as { source: string }).source).toBe('lrc');
    await importFiles([audio('b.mp3')], { knownFingerprints: new Set() });
    expect((put.mock.calls[1] as unknown[])[2]).toEqual({ raw: 'Из тега', source: 'tag' });
  });

  it('без текста третий аргумент не передаётся', async () => {
    await importFiles([audio('c.mp3')], { knownFingerprints: new Set() });
    expect((put.mock.calls[0] as unknown[])[2]).toBeUndefined();
  });

  it('.lrc без аудио цепляется к уже добавленному треку', async () => {
    const attached: string[] = [];
    const report = await importFiles([lrc('old.lrc')], {
      knownFingerprints: new Set(),
      existingTracks: [{ id: 'id-1', fileName: 'old.mp3' }],
      onLyricsAttached: (id) => void attached.push(id),
    });
    expect(attached).toEqual(['id-1']);
    expect(report.lyricsAttached).toBe(1);
    expect(report.lyricsOrphans).toEqual([]);
  });

  it('.lrc без подходящего трека попадает в непривязанные', async () => {
    const report = await importFiles([audio('x.mp3'), lrc('other.lrc')], {
      knownFingerprints: new Set(),
    });
    expect(report.lyricsOrphans).toEqual(['other.lrc']);
    expect(report.lyricsAttached).toBe(0);
  });
});
