import type { LyricsLine, LyricsWord } from '@volna/shared';

// Чистые функции подсветки караоке: по времени находят текущую строку, слово и долю заливки слова.
// Времена - в миллисекундах от начала трека; строки и слова отсортированы (гарантия парсера).

/**
 * Упреждение при выборе строки: декодер часто встаёт на кадр чуть раньше запрошенной позиции
 * (перемотка по клику на строку), и без запаса подсвечивалась бы предыдущая строка.
 */
export const LINE_LEAD_MS = 80;

/** Сколько заливается последнее слово, если конца строки не известно (последняя строка). */
export const LAST_WORD_FALLBACK_MS = 1200;

/** Паузы короче этой не вызывают прокрутку: иначе список дёргался бы туда-сюда. */
export const MIN_SCROLL_PAUSE_MS = 1500;

/**
 * Индекс последней строки с `startMs <= t + leadMs`; -1, если песня ещё не началась.
 * При равных `startMs` побеждает более поздняя строка.
 */
export function findLineIndex(lines: readonly LyricsLine[], tMs: number, leadMs = 0): number {
  const t = tMs + leadMs;
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid]!.startMs <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Индекс последнего слова с `startMs <= t`; -1, если пение строки ещё не началось. */
export function findWordIndex(words: readonly LyricsWord[], tMs: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid]!.startMs <= tMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * Доля заливки слова `wordIndex` в момент `tMs`: (t - word.start) / (next.start - word.start).
 * У последнего слова конец - `line.endMs` (или start + LAST_WORD_FALLBACK_MS, если его нет).
 * Слова до текущего - 1, после - 0; результат всегда в [0, 1].
 */
export function wordProgress(line: LyricsLine, wordIndex: number, tMs: number): number {
  const words = line.words;
  const word = words?.[wordIndex];
  if (!words || !word) return 0;
  if (tMs <= word.startMs) return 0;
  const next = words[wordIndex + 1];
  const end = next ? next.startMs : (line.endMs ?? word.startMs + LAST_WORD_FALLBACK_MS);
  if (end <= word.startMs) return 1;
  return Math.min(1, Math.max(0, (tMs - word.startMs) / (end - word.startMs)));
}

export interface LyricsPosition {
  /** Индекс текущей строки, -1 до начала. */
  line: number;
  /** Индекс текущего слова в строке; -1, если слов нет или пение ещё не началось. */
  word: number;
  /** Доля заливки текущего слова (для строки без слов - 0). */
  progress: number;
}

/** Текущая строка, слово и прогресс слова по времени. */
export function locate(
  lines: readonly LyricsLine[],
  tMs: number,
  leadMs = 0,
): LyricsPosition {
  const line = findLineIndex(lines, tMs, leadMs);
  const current = line >= 0 ? lines[line] : undefined;
  if (!current?.words) return { line, word: -1, progress: 0 };
  const word = findWordIndex(current.words, tMs);
  return { line, word, progress: word >= 0 ? wordProgress(current, word, tMs) : 0 };
}

/** Короткая пауза между строками: к ней список не прокручивается. */
export function isShortPause(line: LyricsLine): boolean {
  return line.text === '' && line.endMs !== null && line.endMs - line.startMs < MIN_SCROLL_PAUSE_MS;
}
