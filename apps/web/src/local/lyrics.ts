import { hasLyricsText, parseLyrics, type ParsedLyrics } from '@volna/shared';
import { getExtension } from './formats';

// Текст песни для локальных файлов: из встроенных тегов или из .lrc с тем же именем.
// В IndexedDB хранится исходный текст (как в БД каталога), разбор - при чтении, через parseLyrics.

export interface StoredLyrics {
  /** Исходный текст: LRC / Enhanced LRC или обычный. */
  raw: string;
  /** Откуда взят: тег файла или парный .lrc. */
  source: 'tag' | 'lrc';
}

/** .lrc крупнее этого не читаем: парсер всё равно режет текст на 64 КБ, а мегабайты - это не текст песни. */
export const MAX_LRC_FILE_BYTES = 512 * 1024;

export function isLrcFile(file: { name: string }): boolean {
  return getExtension(file.name) === 'lrc';
}

/** Ключ для привязки .lrc к треку: имя без расширения, регистр и юникод-форма не важны. */
export function lyricsPairKey(fileName: string): string {
  const i = fileName.lastIndexOf('.');
  const base = i > 0 ? fileName.slice(0, i) : fileName;
  return base.normalize('NFC').trim().toLowerCase();
}

/** Делит выбранные файлы на .lrc и остальные (аудио и всё прочее идёт обычным путём импорта). */
export function splitLyricsFiles<T extends { name: string }>(
  files: readonly T[],
): { lrc: T[]; rest: T[] } {
  const lrc: T[] = [];
  const rest: T[] = [];
  for (const f of files) (isLrcFile(f) ? lrc : rest).push(f);
  return { lrc, rest };
}

/** `[mm:ss.xx]` для строки LRC. */
function lrcTime(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const min = Math.floor(total / 60_000);
  const sec = Math.floor((total % 60_000) / 1000);
  const cs = Math.floor((total % 1000) / 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `[${p(min)}:${p(sec)}.${p(cs)}]`;
}

const TIMESTAMP_MS = 2; // TimestampFormat.milliseconds в music-metadata (SYLT)

interface TagLike {
  text?: unknown;
  syncText?: unknown;
  timeStampFormat?: unknown;
}

function syncToLrc(tag: TagLike): string | undefined {
  if (!Array.isArray(tag.syncText) || tag.syncText.length === 0) return undefined;
  // SYLT с кадрами MPEG без частоты кадров во время не перевести: такой тег не используем
  if (tag.timeStampFormat !== undefined && tag.timeStampFormat !== TIMESTAMP_MS) return undefined;
  const rows: string[] = [];
  for (const item of tag.syncText as { text?: unknown; timestamp?: unknown }[]) {
    if (typeof item?.timestamp !== 'number' || typeof item.text !== 'string') return undefined;
    rows.push(`${lrcTime(item.timestamp)}${item.text.replace(/[\r\n]+/g, ' ').trim()}`);
  }
  return rows.join('\n');
}

/**
 * Исходный текст из `common.lyrics` music-metadata: синхронный (SYLT) в миллисекундах предпочтительнее
 * несинхронного (USLT, Vorbis LYRICS, MP4 ©lyr). Принимает и старый формат - массив строк.
 * Вернёт undefined, если в тегах нет ни одной непустой строки.
 */
export function lyricsFromTags(tags: unknown): string | undefined {
  if (!Array.isArray(tags)) return undefined;
  let plain: string | undefined;
  for (const tag of tags as unknown[]) {
    if (typeof tag === 'string') {
      plain ??= tag.trim() || undefined;
      continue;
    }
    if (typeof tag !== 'object' || tag === null) continue;
    const synced = syncToLrc(tag as TagLike);
    if (synced && hasLyricsText(parseLyrics(synced))) return synced;
    const text = (tag as TagLike).text;
    if (typeof text === 'string') plain ??= text.trim() || undefined;
  }
  return plain;
}

/** Разбор сохранённого текста; null, если непустых строк нет. */
export function parseStoredLyrics(stored: StoredLyrics | undefined | null): ParsedLyrics | null {
  if (!stored || typeof stored.raw !== 'string') return null;
  const parsed = parseLyrics(stored.raw);
  return hasLyricsText(parsed) ? parsed : null;
}

/** Читает .lrc как текст (UTF-8, BOM снимает парсер). null - файл слишком большой, пустой или не читается. */
export async function readLrcFile(file: File): Promise<StoredLyrics | null> {
  if (file.size === 0 || file.size > MAX_LRC_FILE_BYTES) return null;
  try {
    const raw = await file.text();
    return parseStoredLyrics({ raw, source: 'lrc' }) ? { raw, source: 'lrc' } : null;
  } catch {
    return null;
  }
}
