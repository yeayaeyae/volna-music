import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Response } from 'supertest';
import { LocalStorage } from '../../src/media/storage-local.js';
import { setStorage } from '../../src/media/storage.js';
import { Album, Artist, Track, TrackArtist } from '../../src/models/index.js';

/** Парсер supertest для бинарных ответов (audio/*, image/*): тело попадает в res.body как Buffer. */
export function binaryParser(
  res: Response,
  callback: (err: Error | null, body: Buffer) => void,
): void {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
  res.on('error', (error: Error) => callback(error, Buffer.alloc(0)));
}

export function bodyBuffer(res: Response): Buffer {
  return Buffer.isBuffer(res.body) ? res.body : Buffer.alloc(0);
}

/** Детерминированное «аудио»: байт i = i % 251. Любой диапазон проверяется точным сравнением. */
export function fakeAudio(size: number): Buffer {
  return Buffer.from(Array.from({ length: size }, (_, i) => i % 251));
}

export interface TempStorage {
  storage: LocalStorage;
  root: string;
  cleanup: () => Promise<void>;
}

/** Временное local-хранилище, подключённое как активное для маршрутов. */
export async function useTempStorage(): Promise<TempStorage> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'volna-test-storage-'));
  const storage = new LocalStorage(root);
  setStorage(storage);
  return {
    storage,
    root,
    cleanup: async () => {
      setStorage(undefined);
      await rm(root, { recursive: true, force: true });
    },
  };
}

export interface TrackOptions {
  title?: string;
  status?: 'processing' | 'pending_moderation' | 'published' | 'rejected';
  audioKey?: string | null;
  audioUrl?: string | null;
  externalId?: string | null;
  playCount?: number;
}

let counter = 0;

/** Трек с артистом и альбомом (для проверок стрима и прослушиваний). */
export async function createTrack(options: TrackOptions = {}): Promise<Track> {
  counter += 1;
  const artist = await Artist.create({
    userId: null,
    name: `Artist ${counter}`,
    slug: `artist-${counter}-${Date.now()}`,
    bio: null,
    avatarUrl: null,
    externalId: null,
  });
  const album = await Album.create({
    artistId: artist.id,
    title: `Album ${counter}`,
    coverKey: null,
    releaseDate: null,
    externalId: null,
  });
  const status = options.status ?? 'published';
  const hasAudio = options.audioKey !== undefined || options.audioUrl !== undefined;
  const track = await Track.create({
    albumId: album.id,
    title: options.title ?? `Track ${counter}`,
    durationSec: 60,
    trackNumber: 1,
    audioKey: options.audioKey === undefined ? (hasAudio ? null : 'demo/t1.mp3') : options.audioKey,
    originalKey: null,
    audioUrl: options.audioUrl ?? null,
    status,
    rejectReason: null,
    externalId: options.externalId ?? null,
    license: null,
    attribution: null,
    playCount: options.playCount ?? 0,
    publishedAt: status === 'published' ? new Date() : null,
  });
  // главный артист: без него трек невидим (правила видимости каталога действуют и для стриминга)
  await TrackArtist.create({ trackId: track.id, artistId: artist.id, role: 'main' });
  return track;
}
