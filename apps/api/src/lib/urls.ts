/** Публичный префикс обложек; файлы по этому пути отдаёт media-часть сервера. */
export const COVERS_URL_PREFIX = '/media/covers';

/** `cover_key` -> `/media/covers/<key>` (сегменты ключа кодируются), для пустого ключа - null. */
export function coverUrl(key: string | null | undefined): string | null {
  if (!key) return null;
  const path = key
    .split('/')
    .filter((segment) => segment.length > 0)
    .map(encodeURIComponent)
    .join('/');
  return path ? `${COVERS_URL_PREFIX}/${path}` : null;
}

/** Путь потока трека (маршрут реализован в routes/stream.ts). */
export function streamUrl(trackId: number): string {
  return `/api/tracks/${trackId}/stream`;
}
