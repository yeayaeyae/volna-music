import { openDB, type DBSchema } from 'idb';

/** Картинка фона хранится только на устройстве (IndexedDB), на сервер не уходит. */
interface UiDB extends DBSchema {
  bg: { key: string; value: Blob };
}

const KEY = 'image';
const dbPromise = () =>
  openDB<UiDB>('volna-ui', 1, {
    upgrade(db) {
      db.createObjectStore('bg');
    },
  });

export async function saveBackgroundImage(blob: Blob): Promise<void> {
  const db = await dbPromise();
  await db.put('bg', blob, KEY);
}

export async function loadBackgroundImage(): Promise<Blob | undefined> {
  try {
    const db = await dbPromise();
    return await db.get('bg', KEY);
  } catch {
    return undefined;
  }
}

export async function deleteBackgroundImage(): Promise<void> {
  try {
    const db = await dbPromise();
    await db.delete('bg', KEY);
  } catch {
    /* нечего удалять */
  }
}

export const MAX_BG_IMAGE_BYTES = 10 * 1024 * 1024;
export const BG_IMAGE_MAX_SIDE = 1920;
export const ALLOWED_BG_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** null — файл подходит, иначе текст ошибки для пользователя. */
export function validateBackgroundFile(file: { type: string; size: number }): string | null {
  if (!(ALLOWED_BG_TYPES as readonly string[]).includes(file.type)) {
    return 'Поддерживаются только изображения JPEG, PNG и WebP.';
  }
  if (file.size > MAX_BG_IMAGE_BYTES) return 'Файл больше 10 МБ. Выберите изображение поменьше.';
  return null;
}
