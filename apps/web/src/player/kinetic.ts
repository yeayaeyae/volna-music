import type { LyricsLine, LyricsWord } from '@volna/shared';

// Чистая логика кинетического плеера и караоке (docs/design/player-handoff/HANDOFF.md, разделы 3-4).

export const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Сколько «кирпичей» максимум показывает кинетическое название. */
export const MAX_CHUNKS = 4;

/** Слово до этой длины остаётся целым, длиннее режется на куски по CHUNK_SIZE. */
const WHOLE_WORD_MAX = 5;
const CHUNK_SIZE = 4;
/** «Хвост» разрезанного слова короче этого приклеивается к предыдущему куску. */
const MIN_TAIL = 3;

/**
 * Название -> «кирпичи» кинетики. Слова до 5 букв идут целиком, длинные режутся по 4 буквы,
 * короткий хвост (меньше 3 букв) приклеивается к предыдущему куску того же слова. Не больше 4 строк.
 * Целые короткие слова («Я», «ТЫ») остаются отдельными строками и друг к другу не клеятся.
 */
export function titleChunks(title: string): string[] {
  const out: string[] = [];
  for (const word of title.toUpperCase().split(/\s+/)) {
    if (word === '') continue;
    const letters = Array.from(word);
    if (letters.length <= WHOLE_WORD_MAX) {
      out.push(word);
      continue;
    }
    const parts: string[] = [];
    for (let i = 0; i < letters.length; i += CHUNK_SIZE) {
      parts.push(letters.slice(i, i + CHUNK_SIZE).join(''));
    }
    const last = parts[parts.length - 1]!;
    if (parts.length > 1 && Array.from(last).length < MIN_TAIL) {
      parts.pop();
      parts[parts.length - 1] += last;
    }
    out.push(...parts);
  }
  return out.slice(0, MAX_CHUNKS);
}

/** Доля заливки строки `index` из `count` при общем прогрессе `progress` (0..1): строки заливаются по очереди. */
export function chunkFill(progress: number, count: number, index: number): number {
  return clamp01(progress * count - index);
}

/** Инициалы для круга без обложки: первые буквы первых двух слов. */
export function trackInitials(title: string): string {
  return title
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => Array.from(w)[0]!)
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/** Доля длительности строки, на которую растягивается пение, если пословных таймингов нет. */
export const SPREAD_SHARE = 0.85;
/** Длительность последней строки без конца, мс. */
export const LAST_LINE_FALLBACK_MS = 6000;

/**
 * Строка с пословными таймингами. Если `words` есть (Enhanced LRC) - возвращается как есть.
 * Иначе слова делятся поровну на 85 % длительности строки (до начала следующей `nextStartMs`,
 * для последней - 6 с), а `endMs` обрезается до конца пения, чтобы заливка последнего слова
 * закончилась вовремя.
 */
export function withWordTimings(line: LyricsLine, nextStartMs: number | null): LyricsLine {
  if (line.words && line.words.length > 0) return line;
  const tokens = line.text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return line;
  const end = line.endMs ?? nextStartMs ?? line.startMs + LAST_LINE_FALLBACK_MS;
  const span = Math.max(0, end - line.startMs) * SPREAD_SHARE;
  const words: LyricsWord[] = tokens.map((text, i) => ({
    startMs: Math.round(line.startMs + (span * i) / tokens.length),
    text: i < tokens.length - 1 ? `${text} ` : text,
  }));
  return { ...line, words, endMs: Math.round(line.startMs + span) };
}

/** Новая позиция (сек) при перетаскивании названия: ширина `width` px соответствует половине трека. */
export function swipeSeekTarget(
  startSec: number,
  dx: number,
  width: number,
  durationSec: number,
): number {
  if (!(width > 0) || !(durationSec > 0)) return startSec;
  const t = startSec + (dx / width) * durationSec * 0.5;
  return Math.min(Math.max(0, t), Math.max(0, durationSec - 0.01));
}
