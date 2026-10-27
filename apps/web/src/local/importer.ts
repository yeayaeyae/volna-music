import { isQuotaError } from '../lib/format';
import { removeAudio, saveAudio } from './audioStorage';
import { deleteTrackRecord, putTrackRecord, type LocalTrackRecord } from './db';
import { computeFingerprint, isDuplicate } from './dedupe';
import { checkAudioFile, mimeForExtension, resolveExtension } from './formats';
import { readTrackInfo } from './metadata';
import { extensionFor, sniffContainer, verifyAudio } from './verify';

export interface ImportReport {
  added: number;
  /** Имена файлов, которые уже есть в библиотеке. */
  duplicates: string[];
  /** Неподдерживаемый формат (или браузер не умеет его играть). */
  unsupported: string[];
  /** Формат подходит, но файл не читается (повреждён). */
  unreadable: string[];
  /** Не хватило места в хранилище браузера (включая необработанный остаток пачки). */
  noSpace: string[];
}

export interface ImportHooks {
  /** Отпечатки уже добавленных файлов; пополняется по ходу импорта. */
  knownFingerprints: Set<string>;
  onProgress?: (done: number, total: number, current: string) => void;
  onAdded?: (record: LocalTrackRecord, cover?: Blob) => void;
}

export function emptyReport(): ImportReport {
  return { added: 0, duplicates: [], unsupported: [], unreadable: [], noSpace: [] };
}

function newId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Последовательно импортирует файлы, не блокируя интерфейс надолго.
 * Ничего не отправляет на сервер: байты — в OPFS/IndexedDB, метаданные — в IndexedDB.
 */
export async function importFiles(files: File[], hooks: ImportHooks): Promise<ImportReport> {
  const report = emptyReport();

  for (let i = 0; i < files.length; i++) {
    const file = files[i] as File;
    hooks.onProgress?.(i, files.length, file.name);
    await nextTick();

    if (checkAudioFile(file) !== 'ok') {
      report.unsupported.push(file.name);
      continue;
    }

    let fingerprint: string;
    try {
      fingerprint = await computeFingerprint(file);
    } catch {
      report.unreadable.push(file.name);
      continue;
    }
    if (isDuplicate(fingerprint, hooks.knownFingerprints)) {
      report.duplicates.push(file.name);
      continue;
    }

    // расширение и MIME подделать легко (или перепутать), а music-metadata на мусоре не всегда бросает ошибку:
    // формат определяем по содержимому, затем сверяем длительность / пробное декодирование (F-07)
    let info;
    let ext: string;
    try {
      const container = await sniffContainer(file);
      if (!container) throw new Error('unknown container');
      ext = extensionFor(resolveExtension(file) as string, container);
      // подсказка парсеру метаданных — по фактическому формату, а не по имени файла
      const hinted =
        ext === resolveExtension(file)
          ? file
          : new File([file], `${file.name.replace(/\.[^.]*$/, '')}.${ext}`, {
              type: mimeForExtension(ext),
            });
      info = await readTrackInfo(hinted);
      const verdict = await verifyAudio(file, info.durationSec, container);
      if (!verdict.ok) throw new Error('not decodable audio');
      info = { ...info, durationSec: verdict.durationSec ?? info.durationSec };
    } catch {
      report.unreadable.push(file.name);
      continue;
    }

    const id = newId();
    const record: LocalTrackRecord = {
      id,
      fingerprint,
      fileName: file.name,
      ext,
      mime: mimeForExtension(ext),
      size: file.size,
      title: info.title,
      artist: info.artist,
      album: info.album,
      durationSec: info.durationSec,
      addedAt: Date.now(),
      storage: 'opfs',
    };

    try {
      record.storage = await saveAudio(id, ext, file);
      await putTrackRecord(record, info.cover);
    } catch (e) {
      await removeAudio(record);
      await deleteTrackRecord(id).catch(() => {});
      if (isQuotaError(e)) {
        // остаток пачки не обрабатываем: места всё равно нет
        report.noSpace.push(...files.slice(i).map((f) => f.name));
        break;
      }
      report.unreadable.push(file.name);
      continue;
    }

    hooks.knownFingerprints.add(fingerprint);
    report.added++;
    hooks.onAdded?.(record, info.cover);
  }

  hooks.onProgress?.(files.length, files.length, '');
  return report;
}
