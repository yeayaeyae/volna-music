/** Для файлов крупнее этого порога хэшируем только размер + первый и последний мегабайт. */
export const LARGE_FILE_BYTES = 100 * 1024 * 1024;
const EDGE_BYTES = 1024 * 1024;

async function readBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await readBytes(blob));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Отпечаток содержимого файла. Одинаковое содержимое → одинаковый отпечаток
 * независимо от имени и даты изменения.
 */
export async function computeFingerprint(
  file: Blob,
  largeThreshold: number = LARGE_FILE_BYTES,
): Promise<string> {
  if (file.size <= largeThreshold) return `sha256:${await sha256Hex(file)}`;
  const head = await sha256Hex(file.slice(0, EDGE_BYTES));
  const tail = await sha256Hex(file.slice(file.size - EDGE_BYTES));
  return `large:${file.size}:${head}:${tail}`;
}

/** Дубликат ли файл относительно уже известных отпечатков. */
export function isDuplicate(fingerprint: string, known: ReadonlySet<string>): boolean {
  return known.has(fingerprint);
}
