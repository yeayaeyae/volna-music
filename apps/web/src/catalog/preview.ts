/**
 * Поля превью-треков (Deezer, 30 с). Объявлены локально, пока их нет в @volna/shared;
 * все необязательные, так что обычные TrackDto им подходят.
 */
export interface ListenLinks {
  yandex?: string;
  vk?: string;
  spotify?: string;
}

export interface PreviewFields {
  isPreview?: boolean;
  previewSeconds?: number;
  listenLinks?: ListenLinks;
}

export const DEFAULT_PREVIEW_SECONDS = 30;

export const PREVIEW_TOAST = 'Это превью 30 с — полную версию можно открыть в своём сервисе';

export function isPreviewTrack(t: PreviewFields | undefined | null): boolean {
  return t?.isPreview === true;
}

/** Убирает превью (для «Моей волны»). */
export function withoutPreviews<T extends PreviewFields>(items: readonly T[]): T[] {
  return items.filter((t) => !isPreviewTrack(t));
}

export const LISTEN_SERVICES = [
  { key: 'yandex', label: 'Яндекс Музыка' },
  { key: 'vk', label: 'VK' },
  { key: 'spotify', label: 'Spotify' },
] as const;

/** Пункты меню «Слушать полностью»: только те сервисы, для которых есть ссылка. */
export function listenItems(links: ListenLinks | undefined): { label: string; href: string }[] {
  if (!links) return [];
  return LISTEN_SERVICES.flatMap((s) => {
    const href = links[s.key];
    return href ? [{ label: s.label, href }] : [];
  });
}

let toastShown = false;
/** Показывать ли тост про превью: true один раз за сессию. */
export function takePreviewToast(): boolean {
  if (toastShown) return false;
  toastShown = true;
  return true;
}
export function resetPreviewToastForTests(): void {
  toastShown = false;
}
