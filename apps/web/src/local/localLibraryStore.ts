import { create } from 'zustand';
import { queryClient } from '../queryClient';
import { usePlayerStore } from '../player/playerStore';
import type { PlayerTrack } from '../player/types';
import { pushToast } from '../toast/toastStore';
import { readAudio, removeAllAudio, removeAudio } from './audioStorage';
import {
  clearAllRecords,
  deleteTrackRecord,
  listCovers,
  getStoredLyrics,
  listTrackRecords,
  putLyrics,
  type LocalTrackRecord,
} from './db';
import { importFiles, type ImportReport } from './importer';
import { parseStoredLyrics } from './lyrics';

export interface StorageUsage {
  usage: number;
  quota: number;
}

interface LocalLibraryState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  tracks: LocalTrackRecord[];
  /** object URL обложек по id трека. */
  coverUrls: Record<string, string>;
  importing: { done: number; total: number; current: string } | null;
  report: ImportReport | null;
  /** null — ещё не спрашивали или API недоступен. */
  persisted: boolean | null;
  usage: StorageUsage | null;

  load: () => Promise<void>;
  addFiles: (files: File[]) => Promise<void>;
  remove: (id: string) => Promise<void>;
  removeAll: () => Promise<void>;
  refreshUsage: () => Promise<void>;
  dismissReport: () => void;
}

export const LOCAL_ID_PREFIX = 'local:';

export function toPlayerTrack(record: LocalTrackRecord, coverUrl?: string): PlayerTrack {
  return {
    id: `${LOCAL_ID_PREFIX}${record.id}`,
    title: record.title,
    artist: record.artist,
    album: record.album || undefined,
    durationSec: record.durationSec,
    coverUrl,
    source: 'local',
    // object URL освобождает плеер при смене трека
    getSrc: async () => URL.createObjectURL(await readAudio(record)),
    getLyrics: async () => parseStoredLyrics(await getStoredLyrics(record.id)),
  };
}

/** Ключ запроса текста локального трека (TanStack Query); id - без префикса `local:`. */
export const localLyricsKey = (recordId: string) => ['local-lyrics', recordId] as const;

/** Просит браузер не вычищать хранилище; результат кладёт в стор (null — API недоступен). */
async function requestPersist(): Promise<void> {
  if (typeof navigator === 'undefined' || typeof navigator.storage?.persist !== 'function') return;
  try {
    const persisted =
      (await navigator.storage.persisted?.()) || (await navigator.storage.persist());
    useLocalLibrary.setState({ persisted });
  } catch {
    /* не критично */
  }
}

function revoke(urls: Iterable<string>) {
  for (const u of urls) URL.revokeObjectURL(u);
}

export const useLocalLibrary = create<LocalLibraryState>((set, get) => ({
  status: 'idle',
  tracks: [],
  coverUrls: {},
  importing: null,
  report: null,
  persisted: null,
  usage: null,

  load: async () => {
    if (get().status === 'loading') return;
    set({ status: 'loading' });
    try {
      const [records, covers] = await Promise.all([listTrackRecords(), listCovers()]);
      revoke(Object.values(get().coverUrls));
      const coverUrls: Record<string, string> = {};
      for (const [id, blob] of covers) coverUrls[id] = URL.createObjectURL(blob);
      set({ tracks: records, coverUrls, status: 'ready' });
      if (records.length > 0) void requestPersist();
    } catch {
      set({ status: 'error' });
    }
    void get().refreshUsage();
  },

  addFiles: async (files) => {
    if (get().importing || files.length === 0) return;
    set({ report: null, importing: { done: 0, total: files.length, current: '' } });

    // просим браузер не очищать данные; вызов — в рамках жеста пользователя
    await requestPersist();

    if (get().status !== 'ready') await get().load();

    try {
      const report = await importFiles(files, {
        knownFingerprints: new Set(get().tracks.map((t) => t.fingerprint)),
        existingTracks: get().tracks,
        onLyricsAttached: async (trackId, lyrics) => {
          await putLyrics(trackId, lyrics);
          await queryClient.invalidateQueries({ queryKey: localLyricsKey(trackId) });
        },
        onProgress: (done, total, current) => set({ importing: { done, total, current } }),
        onAdded: (record, cover) =>
          set((s) => ({
            tracks: [...s.tracks, record],
            coverUrls: cover
              ? { ...s.coverUrls, [record.id]: URL.createObjectURL(cover) }
              : s.coverUrls,
          })),
      });
      set({ report });
    } catch {
      pushToast('Не удалось добавить файлы', 'error');
    } finally {
      set({ importing: null });
      void get().refreshUsage();
    }
  },

  remove: async (id) => {
    const record = get().tracks.find((t) => t.id === id);
    if (!record) return;
    // сначала убираем из очереди плеера: если трек играл — плеер перейдёт к следующему
    usePlayerStore.getState().removeFromQueue([`${LOCAL_ID_PREFIX}${id}`]);
    await removeAudio(record);
    await deleteTrackRecord(id);
    const cover = get().coverUrls[id];
    if (cover) URL.revokeObjectURL(cover);
    set((s) => {
      const coverUrls = { ...s.coverUrls };
      delete coverUrls[id];
      return { tracks: s.tracks.filter((t) => t.id !== id), coverUrls };
    });
    void get().refreshUsage();
  },

  removeAll: async () => {
    const ids = get().tracks.map((t) => `${LOCAL_ID_PREFIX}${t.id}`);
    usePlayerStore.getState().removeFromQueue(ids);
    await removeAllAudio();
    await clearAllRecords();
    revoke(Object.values(get().coverUrls));
    set({ tracks: [], coverUrls: {} });
    void get().refreshUsage();
  },

  refreshUsage: async () => {
    try {
      const est = await navigator.storage?.estimate?.();
      if (est && typeof est.usage === 'number' && typeof est.quota === 'number') {
        set({ usage: { usage: est.usage, quota: est.quota } });
      }
    } catch {
      /* оценка недоступна */
    }
  },

  dismissReport: () => set({ report: null }),
}));
