import {
  hasLyricsText,
  parseLyrics,
  type LyricsDto,
  type LyricsFormat,
  type LyricsSource,
} from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { select, trackVisible } from './catalog-sql.js';

/**
 * Текст видимого трека в виде готовой структуры (строки, слова). Нет трека, он невидим по правилам
 * каталога, текста нет или в нём нет ни одной непустой строки - 404 NOT_FOUND.
 */
export async function getLyrics(trackId: number): Promise<LyricsDto> {
  const rows = await select<{
    format: LyricsFormat;
    raw: string;
    source: LyricsSource;
    language: string | null;
  }>(
    `SELECT l.format, l.raw, l.source, l.language
       FROM track_lyrics l JOIN tracks t ON t.id = l.track_id
      WHERE l.track_id = :id AND ${trackVisible('t')}`,
    { id: trackId },
  );
  const row = rows[0];
  if (!row) throw new HttpError(404, 'NOT_FOUND', 'Текст песни не найден');
  const parsed = parseLyrics(row.raw, row.format);
  if (!hasLyricsText(parsed)) throw new HttpError(404, 'NOT_FOUND', 'Текст песни не найден');
  return {
    format: parsed.format,
    lines: parsed.lines,
    source: row.source,
    ...(row.language ? { language: row.language } : {}),
  };
}
