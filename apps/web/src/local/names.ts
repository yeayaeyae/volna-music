export const UNKNOWN_ARTIST = 'Неизвестный исполнитель';

/** Название трека из имени файла: без расширения, без подчёркиваний и лишних пробелов. */
export function titleFromFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  const dot = base.lastIndexOf('.');
  const noExt = dot > 0 ? base.slice(0, dot) : base;
  const cleaned = noExt.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || 'Без названия';
}

function clean(v: string | undefined | null): string | undefined {
  const t = v?.replace(/\s+/g, ' ').trim();
  return t ? t : undefined;
}

export interface RawTags {
  title?: string | null;
  artist?: string | null;
  album?: string | null;
}

/** Собирает итоговые поля, подставляя запасные значения для отсутствующих тегов. */
export function resolveTrackText(fileName: string, tags: RawTags) {
  return {
    title: clean(tags.title) ?? titleFromFileName(fileName),
    artist: clean(tags.artist) ?? UNKNOWN_ARTIST,
    album: clean(tags.album) ?? '',
  };
}
