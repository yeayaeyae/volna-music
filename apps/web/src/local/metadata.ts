import { shrinkImage } from '../lib/image';
import { resolveTrackText } from './names';

export const COVER_MAX_SIDE = 512;

export interface ParsedTrackInfo {
  title: string;
  artist: string;
  album: string;
  durationSec?: number;
  cover?: Blob;
}

/**
 * Читает теги и обложку из файла (music-metadata, подгружается лениво — библиотека тяжёлая).
 * Бросает ошибку, если файл не читается как аудио (повреждён / не тот формат).
 */
export async function readTrackInfo(file: File): Promise<ParsedTrackInfo> {
  const { parseBlob, selectCover } = await import('music-metadata');
  const meta = await parseBlob(file, { duration: true });

  const text = resolveTrackText(file.name, {
    title: meta.common.title,
    artist: meta.common.artist ?? meta.common.albumartist,
    album: meta.common.album,
  });

  const duration = meta.format.duration;
  const durationSec =
    typeof duration === 'number' && Number.isFinite(duration) ? duration : undefined;

  let cover: Blob | undefined;
  const picture = selectCover(meta.common.picture);
  if (picture) {
    // копия в обычный ArrayBuffer: Uint8Array может смотреть на SharedArrayBuffer/чужой буфер
    const original = new Blob([new Uint8Array(picture.data)], { type: picture.format });
    try {
      cover = await shrinkImage(original, COVER_MAX_SIDE, 0.85);
    } catch {
      cover = original; // не удалось уменьшить — сохраняем как есть
    }
  }

  return { ...text, durationSec, cover };
}
