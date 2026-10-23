import { isQuotaError } from '../lib/format';
import { getFallbackFile, putFallbackFile, type LocalTrackRecord } from './db';

const DIR_NAME = 'volna-local';

/** OPFS с записью с главного потока (createWritable) есть не везде — например, нет в Safari. */
export function opfsAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage?.getDirectory === 'function' &&
    typeof FileSystemFileHandle !== 'undefined' &&
    'createWritable' in FileSystemFileHandle.prototype
  );
}

async function opfsDir(create = true): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR_NAME, { create });
}

const fileName = (r: Pick<LocalTrackRecord, 'id' | 'ext'>) => `${r.id}.${r.ext}`;

/**
 * Сохраняет байты файла. Предпочитает OPFS, при её недоступности или сбое (кроме нехватки места)
 * — IndexedDB. При QuotaExceededError недописанные данные удаляются, ошибка пробрасывается.
 */
export async function saveAudio(
  id: string,
  ext: string,
  blob: Blob,
): Promise<LocalTrackRecord['storage']> {
  if (opfsAvailable()) {
    const name = `${id}.${ext}`;
    let dir: FileSystemDirectoryHandle | null = null;
    try {
      dir = await opfsDir();
      const handle = await dir.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (e) {
        await writable.abort().catch(() => {});
        throw e;
      }
      return 'opfs';
    } catch (e) {
      await dir?.removeEntry(name).catch(() => {});
      if (isQuotaError(e)) throw e;
      // любая другая проблема с OPFS — пробуем IndexedDB
    }
  }
  await putFallbackFile(id, blob);
  return 'idb';
}

/** Читает сохранённый файл; бросает ошибку, если браузер его уже удалил. */
export async function readAudio(record: LocalTrackRecord): Promise<Blob> {
  if (record.storage === 'opfs') {
    const dir = await opfsDir(false);
    const file = await (await dir.getFileHandle(fileName(record))).getFile();
    // у файла из OPFS нет MIME — задаём явно, иначе Safari может отказаться играть
    return file.slice(0, file.size, record.mime);
  }
  const blob = await getFallbackFile(record.id);
  if (!blob) throw new Error('Файл не найден в хранилище браузера');
  return blob.type ? blob : blob.slice(0, blob.size, record.mime);
}

export async function removeAudio(record: LocalTrackRecord): Promise<void> {
  if (record.storage !== 'opfs') return; // из IndexedDB удаляет deleteTrackRecord
  try {
    const dir = await opfsDir(false);
    await dir.removeEntry(fileName(record));
  } catch {
    /* файла уже нет */
  }
}

export async function removeAllAudio(): Promise<void> {
  if (!opfsAvailable()) return;
  try {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry(DIR_NAME, { recursive: true });
  } catch {
    /* каталога нет */
  }
}
