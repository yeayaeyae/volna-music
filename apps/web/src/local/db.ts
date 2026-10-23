import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export interface LocalTrackRecord {
  id: string;
  /** Отпечаток содержимого (см. dedupe.ts) — по нему ищем дубликаты. */
  fingerprint: string;
  fileName: string;
  /** Расширение, под которым файл хранится (mp3, flac, …). */
  ext: string;
  mime: string;
  size: number;
  title: string;
  artist: string;
  album: string;
  durationSec?: number;
  addedAt: number;
  /** Где лежат байты: Origin Private File System или (запасной вариант) IndexedDB. */
  storage: 'opfs' | 'idb';
}

interface LocalDB extends DBSchema {
  tracks: {
    key: string;
    value: LocalTrackRecord;
    indexes: { 'by-fingerprint': string };
  };
  covers: { key: string; value: Blob };
  /** Запасное хранилище байтов, если OPFS недоступна. */
  files: { key: string; value: Blob };
}

let dbPromise: Promise<IDBPDatabase<LocalDB>> | null = null;

export function getDb(): Promise<IDBPDatabase<LocalDB>> {
  dbPromise ??= openDB<LocalDB>('volna-local', 1, {
    upgrade(db) {
      const tracks = db.createObjectStore('tracks', { keyPath: 'id' });
      tracks.createIndex('by-fingerprint', 'fingerprint');
      db.createObjectStore('covers');
      db.createObjectStore('files');
    },
  });
  return dbPromise;
}

export async function listTrackRecords(): Promise<LocalTrackRecord[]> {
  return (await getDb()).getAll('tracks');
}

export async function listCovers(): Promise<Map<string, Blob>> {
  const db = await getDb();
  const keys = await db.getAllKeys('covers');
  const blobs = await db.getAll('covers');
  return new Map(keys.map((k, i) => [k, blobs[i] as Blob]));
}

/** Метаданные и обложка пишутся одной транзакцией. */
export async function putTrackRecord(record: LocalTrackRecord, cover?: Blob): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['tracks', 'covers'], 'readwrite');
  await Promise.all([
    tx.objectStore('tracks').put(record),
    cover ? tx.objectStore('covers').put(cover, record.id) : Promise.resolve(),
    tx.done,
  ]);
}

export async function deleteTrackRecord(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['tracks', 'covers', 'files'], 'readwrite');
  await Promise.all([
    tx.objectStore('tracks').delete(id),
    tx.objectStore('covers').delete(id),
    tx.objectStore('files').delete(id),
    tx.done,
  ]);
}

export async function clearAllRecords(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['tracks', 'covers', 'files'], 'readwrite');
  await Promise.all([
    tx.objectStore('tracks').clear(),
    tx.objectStore('covers').clear(),
    tx.objectStore('files').clear(),
    tx.done,
  ]);
}

export async function putFallbackFile(id: string, blob: Blob): Promise<void> {
  await (await getDb()).put('files', blob, id);
}

export async function getFallbackFile(id: string): Promise<Blob | undefined> {
  return (await getDb()).get('files', id);
}
