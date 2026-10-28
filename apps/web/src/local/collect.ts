import { looksLikeAudio } from './formats';
import { isLrcFile } from './lyrics';

/** Аудио и тексты песен (.lrc): остальное из папок молча пропускаем. */
const wanted = (file: File) => looksLikeAudio(file) || isLrcFile(file);

/** Минимальный тип showDirectoryPicker (есть в Chromium, нет в lib.dom). */
type PickerWindow = Window & {
  showDirectoryPicker?: (opts?: {
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandle>;
};

export function supportsDirectoryPicker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as PickerWindow).showDirectoryPicker === 'function'
  );
}

export function supportsDirectoryInput(): boolean {
  return typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input');
}

/** Кнопку «Добавить папку» показываем, только если браузер умеет выбирать папки. */
export function supportsFolderImport(): boolean {
  return supportsDirectoryPicker() || supportsDirectoryInput();
}

/** Рекурсивно собирает аудиофайлы из папки, выбранной через showDirectoryPicker. Возвращает null при отмене. */
export async function pickDirectoryFiles(): Promise<File[] | null> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) return null;
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await picker.call(window, { mode: 'read' });
  } catch (e) {
    if ((e as { name?: string }).name === 'AbortError') return null;
    throw e;
  }
  const out: File[] = [];
  await walkDirectoryHandle(handle, out);
  return out;
}

async function walkDirectoryHandle(dir: FileSystemDirectoryHandle, out: File[]): Promise<void> {
  for await (const entry of dir.values()) {
    if (entry.kind === 'directory') {
      await walkDirectoryHandle(entry as FileSystemDirectoryHandle, out);
    } else {
      const file = await (entry as FileSystemFileHandle).getFile();
      if (wanted(file)) out.push(file);
    }
  }
}

/** Файлы из <input webkitdirectory>: оставляем только аудио (обложки, .cue и т. п. игнорируем молча). */
export function audioFilesFromInput(list: FileList | null): File[] {
  return Array.from(list ?? []).filter(wanted);
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

function entryToFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function walkEntry(entry: FileSystemEntry, out: File[], insideFolder: boolean) {
  if (entry.isFile) {
    const file = await entryToFile(entry as FileSystemFileEntry);
    // отдельно перетащенные файлы проверяем потом и сообщаем о неподдерживаемых;
    // из вложенных папок берём только аудио
    if (!insideFolder || wanted(file)) out.push(file);
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries отдаёт порциями — читаем, пока не вернётся пустой массив
    for (;;) {
      const batch = await readEntries(reader);
      if (batch.length === 0) break;
      for (const child of batch) await walkEntry(child, out, true);
    }
  }
}

/** Файлы из drag&drop, включая вложенные папки. Вызывать синхронно из обработчика drop. */
export async function filesFromDrop(dt: DataTransfer): Promise<File[]> {
  // webkitGetAsEntry нужно вызвать синхронно, до первого await — потом DataTransfer очищается
  const entries: (FileSystemEntry | null)[] = [];
  const plain: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== 'file') continue;
    const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
    else {
      const f = item.getAsFile();
      if (f) plain.push(f);
    }
  }
  if (entries.length === 0 && plain.length === 0) return Array.from(dt.files ?? []);

  const out: File[] = [...plain];
  for (const entry of entries) if (entry) await walkEntry(entry, out, false);
  return out;
}
