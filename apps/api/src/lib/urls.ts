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

/** Превью обложки; нет превью - полная обложка; нет обложки - null. */
export function coverThumbUrl(
  thumbKey: string | null | undefined,
  coverKey: string | null | undefined,
): string | null {
  return coverUrl(thumbKey) ?? coverUrl(coverKey);
}

/** Путь потока трека (маршрут реализован в routes/stream.ts). */
export function streamUrl(trackId: number): string {
  return `/api/tracks/${trackId}/stream`;
}
