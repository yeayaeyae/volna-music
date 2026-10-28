import { z } from 'zod';

// Тексты песен (караоке): контракт GET /tracks/:id/lyrics (docs/API.md, раздел Lyrics) и парсер LRC.
// Парсер - чистая функция без зависимостей от окружения: его используют API и фронт (локальные файлы).

export const LYRICS_FORMATS = ['lrc', 'plain'] as const;
export type LyricsFormat = (typeof LYRICS_FORMATS)[number];

export const LYRICS_SOURCES = ['manual', 'jamendo', 'demo'] as const;
export type LyricsSource = (typeof LYRICS_SOURCES)[number];

/** Максимальный размер исходного текста (байт); то же ограничение стоит CHECK в БД. */
export const LYRICS_MAX_BYTES = 64 * 1024;
/** Защитные лимиты парсера. */
export const LYRICS_MAX_LINES = 2000;
export const LYRICS_MAX_LINE_LENGTH = 500;

export const lyricsWordSchema = z.object({
  /** начало слова, мс от начала трека */
  startMs: z.number().int().min(0),
  /** текст слова; пробел между словами входит в text предыдущего слова */
  text: z.string(),
});
export type LyricsWord = z.infer<typeof lyricsWordSchema>;

export const lyricsLineSchema = z.object({
  startMs: z.number().int().min(0),
  /** начало следующей строки; null у последней строки и у всех строк формата plain */
  endMs: z.number().int().min(0).nullable(),
  /** пустая строка - пауза (в plain - разрыв между куплетами) */
  text: z.string(),
  /** есть только у строк с пословной разметкой; words.map(w => w.text).join('') === text */
  words: z.array(lyricsWordSchema).min(1).optional(),
});
export type LyricsLine = z.infer<typeof lyricsLineSchema>;

export const lyricsDtoSchema = z.object({
  format: z.enum(LYRICS_FORMATS),
  lines: z.array(lyricsLineSchema),
  source: z.enum(LYRICS_SOURCES),
  language: z.string().min(2).max(10).optional(),
});
export type LyricsDto = z.infer<typeof lyricsDtoSchema>;

/** Результат парсера: без source/language (их знает только хранилище). */
export interface ParsedLyrics {
  format: LyricsFormat;
  lines: LyricsLine[];
}

const TIME_RE = /^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/;
const META_RE = /^([A-Za-z#]+)\s*:(.*)$/s;
const LEADING_TAGS_RE = /^(?:\s*\[[^\]\r\n]*\])+/;
const TAG_RE = /\[([^\]\r\n]*)\]/g;
const WORD_MARK_RE = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** `mm:ss`, `mm:ss.x`, `mm:ss.xx`, `mm:ss.xxx` -> мс; null, если секунд 60 и больше. */
function timeToMs(min: string, sec: string, frac: string | undefined): number | null {
  const seconds = Number(sec);
  if (seconds >= 60) return null;
  const ms = frac === undefined ? 0 : Number(frac.padEnd(3, '0'));
  return Number(min) * 60_000 + seconds * 1000 + ms;
}

function parseTag(tag: string): number | null {
  const m = TIME_RE.exec(tag.trim());
  return m ? timeToMs(m[1]!, m[2]!, m[3]) : null;
}

interface Segment {
  startMs: number;
  text: string;
}

/** Делит текст строки по `<mm:ss.xx>`; null, если пометок слов нет. */
function splitWords(body: string): { head: string; segments: Segment[] } | null {
  const timed: { index: number; length: number; ms: number }[] = [];
  for (const m of body.matchAll(WORD_MARK_RE)) {
    const ms = timeToMs(m[1]!, m[2]!, m[3]);
    if (ms !== null) timed.push({ index: m.index, length: m[0].length, ms });
  }
  if (timed.length === 0) return null;
  const head = body.slice(0, timed[0]!.index);
  const segments = timed.map((x, i) => {
    const to = i + 1 < timed.length ? timed[i + 1]!.index : body.length;
    return { startMs: x.ms, text: body.slice(x.index + x.length, to) };
  });
  return { head, segments };
}

const collapse = (s: string) => s.replace(CONTROL_RE, '').replace(/[\s\u00a0]+/g, ' ');

/** Собирает слова и текст строки; конкатенация words[].text совпадает с text. */
function buildWords(
  head: string,
  segments: Segment[],
  lineStartMs: number,
): { text: string; words: LyricsWord[] } {
  const words: LyricsWord[] = [];
  const push = (startMs: number, raw: string) => {
    let text = collapse(raw);
    if (text === '') return;
    const prev = words[words.length - 1];
    if (text === ' ') {
      if (prev && !prev.text.endsWith(' ')) prev.text += ' ';
      return;
    }
    if (prev?.text.endsWith(' ') && text.startsWith(' ')) text = text.slice(1);
    words.push({ startMs, text });
  };
  push(lineStartMs, head);
  for (const s of segments) push(s.startMs, s.text);

  if (words.length > 0) {
    words[0]!.text = words[0]!.text.trimStart();
    words[words.length - 1]!.text = words[words.length - 1]!.text.trimEnd();
  }
  const kept = words.filter((w) => w.text !== '');
  // времена слов не убывают и не раньше начала строки
  let prevMs = lineStartMs;
  for (const w of kept) {
    w.startMs = Math.max(w.startMs, prevMs);
    prevMs = w.startMs;
  }
  return { text: kept.map((w) => w.text).join(''), words: kept };
}

function splitLines(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .replace(/^\uFEFF/, '')
    .slice(0, LYRICS_MAX_BYTES)
    .replace(CONTROL_RE, '')
    .split(/\r\n|\r|\n/);
}

/** Разбор plain-текста: строки без времени; пустые строки сохраняются как разрыв (не более одной подряд). */
export function parsePlainLyrics(raw: string): ParsedLyrics {
  const lines: LyricsLine[] = [];
  for (const source of splitLines(raw)) {
    const text = collapse(source).trim().slice(0, LYRICS_MAX_LINE_LENGTH);
    if (text === '' && (lines.length === 0 || lines[lines.length - 1]!.text === '')) continue;
    lines.push({ startMs: 0, endMs: null, text });
    if (lines.length >= LYRICS_MAX_LINES) break;
  }
  while (lines.length > 0 && lines[lines.length - 1]!.text === '') lines.pop();
  return { format: 'plain', lines };
}

/**
 * Разбор LRC / Enhanced LRC (A2). Никогда не бросает исключений.
 *
 * - таймкоды `[mm:ss.xx]`, `[mm:ss.xxx]` (также `[mm:ss]`), несколько на одной строке;
 * - слова `<mm:ss.xx>` -> `words`; при нескольких таймкодах строки слова сдвигаются вместе с ней;
 * - `[offset:±ms]`: по спецификации LRC положительное значение сдвигает текст раньше (время = метка - offset);
 * - метатеги (ar, ti, al, by, ...) игнорируются; строки без таймкода в LRC-документе отбрасываются;
 * - строка с таймкодом и пустым текстом - пауза (`text: ''`);
 * - строки сортируются по времени (стабильно), `endMs` = начало следующей строки с большим временем;
 * - если ни одного таймкода не найдено, текст разбирается как plain.
 */
export function parseLrc(raw: string): ParsedLyrics {
  let offsetMs = 0;
  const timed: LyricsLine[] = [];
  try {
    outer: for (const source of splitLines(raw)) {
      const tagsMatch = LEADING_TAGS_RE.exec(source);
      if (!tagsMatch) continue;
      const times: number[] = [];
      for (const tag of tagsMatch[0].matchAll(TAG_RE)) {
        const ms = parseTag(tag[1]!);
        if (ms !== null) {
          times.push(ms);
          continue;
        }
        const meta = META_RE.exec(tag[1]!.trim());
        if (meta && meta[1]!.toLowerCase() === 'offset') {
          const value = Number(meta[2]!.trim());
          if (meta[2]!.trim() !== '' && Number.isFinite(value)) offsetMs = Math.trunc(value);
        }
      }
      if (times.length === 0) continue;

      const body = source.slice(tagsMatch[0].length);
      const split = splitWords(body);
      for (const time of times) {
        if (timed.length >= LYRICS_MAX_LINES) break outer;
        if (split) {
          const shift = time - times[0]!;
          const { text, words } = buildWords(
            split.head,
            split.segments.map((s) => ({ startMs: s.startMs + shift, text: s.text })),
            time,
          );
          const fits = text.length <= LYRICS_MAX_LINE_LENGTH;
          timed.push({
            startMs: time,
            endMs: null,
            text: text.slice(0, LYRICS_MAX_LINE_LENGTH),
            ...(words.length > 0 && fits ? { words } : {}),
          });
        } else {
          const text = collapse(body).trim().slice(0, LYRICS_MAX_LINE_LENGTH);
          timed.push({ startMs: time, endMs: null, text });
        }
      }
    }
  } catch {
    // мусор не должен ронять парсер: возвращаем то, что успели разобрать
  }

  if (timed.length === 0) return parsePlainLyrics(typeof raw === 'string' ? raw : '');

  for (const line of timed) {
    line.startMs = Math.max(0, line.startMs - offsetMs);
    for (const w of line.words ?? []) w.startMs = Math.max(0, w.startMs - offsetMs);
  }
  const lines = timed
    .map((line, index) => ({ line, index }))
    .sort((a, b) => a.line.startMs - b.line.startMs || a.index - b.index)
    .map((x) => x.line);
  for (const [i, line] of lines.entries()) {
    const next = lines.slice(i + 1).find((l) => l.startMs > line.startMs);
    line.endMs = next ? next.startMs : null;
  }
  return { format: 'lrc', lines };
}

/** Разбор по формату из БД: `lrc` понимает таймкоды (без них вернёт plain), `plain` их не ищет. */
export function parseLyrics(raw: string, format: LyricsFormat = 'lrc'): ParsedLyrics {
  return format === 'plain' ? parsePlainLyrics(raw) : parseLrc(raw);
}

/** true, если после разбора есть хотя бы одна непустая строка. */
export function hasLyricsText(parsed: ParsedLyrics): boolean {
  return parsed.lines.some((l) => l.text !== '');
}
