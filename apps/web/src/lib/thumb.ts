/**
 * Миниатюра обложки: сервер отдаёт `coverThumbUrl` (WebP 80-160 px), старый ответ - только `coverUrl`.
 * Для миниатюр (строки, карточки, диск плеера) берём превью, иначе полную обложку.
 */
export function thumbOf(
  item: { coverUrl?: string | null; coverThumbUrl?: string | null } | null | undefined,
): string | undefined {
  return item?.coverThumbUrl ?? item?.coverUrl ?? undefined;
}
