import { z } from 'zod';
import type { TrackDto } from './catalog.js';
import { playlistTitleSchema } from './library.js';

// Перенос музыки: типы, схемы тел запросов и чистые парсеры текста/CSV
// (контракт: docs/API.md, раздел Import). Парсеры не используют Node API и годятся для фронта.

export const IMPORT_MAX_ITEMS = 2000;
export const IMPORT_MAX_BYTES = 1_000_000;
export const IMPORT_MATCH_MAX_ITEMS = 500;
export const IMPORT_FIELD_MAX = 300;
export const IMPORT_APPLY_MAX_TRACKS = 2000;
/** Строка текстового списка длиннее считается мусором. */
const TEXT_LINE_MAX = 500;

export interface ImportItem {
  artist: string;
  title: string;
  album?: string;
}

export interface ImportParseResult {
  items: ImportItem[];
  /** пропущенные строки/записи (пустые не считаются) */
  skipped: number;
  /** позиций было больше IMPORT_MAX_ITEMS: возвращены первые */
  truncated: boolean;
  /** CSV: не найдены колонки названия и артиста */
  problem?: 'no_header';
}

export type ImportSourceKind = 'text' | 'csv';

// ---------- общие помощники ----------

const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
const HAS_WORD_CHAR = /[\p{L}\p{N}]/u;

function clean(value: string): string {
  return value.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim();
}

const QUOTE_PAIRS: Array<[string, string]> = [
  ['"', '"'],
  ['«', '»'],
  ['“', '”'],
  ["'", "'"],
];

function stripQuotes(value: string): string {
  for (const [open, close] of QUOTE_PAIRS) {
    if (value.length >= 2 && value.startsWith(open) && value.endsWith(close)) {
      return value.slice(1, -1).trim();
    }
  }
  return value;
}

function makeItem(artist: string, title: string, album?: string): ImportItem | null {
  const a = stripQuotes(clean(artist));
  const t = stripQuotes(clean(title));
  if (!HAS_WORD_CHAR.test(a) || !HAS_WORD_CHAR.test(t)) return null;
  if (a.length > IMPORT_FIELD_MAX || t.length > IMPORT_FIELD_MAX) return null;
  const al = album === undefined ? '' : clean(album);
  return {
    artist: a,
    title: t,
    ...(al !== '' && al.length <= IMPORT_FIELD_MAX && { album: al }),
  };
}

// ---------- text ----------

/** Нумерация в начале строки: «1.», «01)», «(3)», «#4», «5 -» (только если дальше есть второй разделитель). */
const NUMBERING = [
  /^\(?\d{1,4}[.)\]:]\s+/,
  /^\d{1,4}\)\s*(?=\D)/,
  /^#\d{1,4}\s+/,
  /^\d{1,4}\s*[-–—]\s+(?=.+\s[-–—]\s)/,
];
/** Длительность в конце: «3:45», «(3:45)», «[1:02:03]», «- 3:45». */
const DURATION = /\s*[-–—]?\s*[[(]?\b\d{1,2}:\d{2}(?::\d{2})?[\])]?\s*$/;
/** Первый разделитель «Артист — Трек»: тире с пробелами, длинное тире без пробелов или табуляция. */
const TEXT_SEPARATOR = /\s+[-–—]\s+|\s*[–—]\s*|\t/;

function parseTextLine(rawLine: string): ImportItem | null {
  let line = rawLine.replace(INVISIBLE, '').trim();
  if (line === '' || line.length > TEXT_LINE_MAX) return null;
  if (/^https?:\/\//i.test(line)) return null;
  for (const pattern of NUMBERING) {
    const stripped = line.replace(pattern, '');
    if (stripped !== line) {
      line = stripped.trim();
      break;
    }
  }
  line = line.replace(DURATION, '').trim();
  const match = TEXT_SEPARATOR.exec(line);
  if (!match) return null;
  const artist = line.slice(0, match.index);
  const title = line.slice(match.index + match[0].length);
  return makeItem(artist, title);
}

/** Текстовый список: одна позиция на строку, строго «Артист — Трек». */
export function parseImportText(content: string): ImportParseResult {
  const items: ImportItem[] = [];
  let skipped = 0;
  let truncated = false;
  for (const line of content.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    if (line.trim() === '') continue;
    const item = parseTextLine(line);
    if (!item) {
      skipped += 1;
      continue;
    }
    if (items.length >= IMPORT_MAX_ITEMS) {
      truncated = true;
      break;
    }
    items.push(item);
  }
  return { items, skipped, truncated };
}

// ---------- csv ----------

const DELIMITERS = [',', ';', '\t', '|'] as const;

/** Разделитель по первой непустой записи: символ, чаще всего встречающийся вне кавычек. */
export function detectCsvDelimiter(text: string): string {
  const counts = new Map<string, number>(DELIMITERS.map((d) => [d, 0]));
  let inQuotes = false;
  for (const ch of text.replace(/^\uFEFF/, '')) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (ch === '\n' || ch === '\r') {
        if ([...counts.values()].some((n) => n > 0)) break;
        continue;
      }
      if (counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
    }
  }
  let best: string = ',';
  let bestCount = 0;
  for (const d of DELIMITERS) {
    const n = counts.get(d)!;
    if (n > bestCount) {
      best = d;
      bestCount = n;
    }
  }
  return best;
}

/** RFC 4180: кавычки, удвоенные кавычки, переводы строк внутри полей. */
export function parseCsvRecords(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  const endField = () => {
    record.push(field);
    field = '';
  };
  const endRecord = () => {
    endField();
    if (record.length > 1 || record[0]!.trim() !== '') records.push(record);
    record = [];
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') inQuotes = true;
    else if (ch === delimiter) endField();
    else if (ch === '\n') endRecord();
    else if (ch === '\r') {
      if (src[i + 1] === '\n') i += 1;
      endRecord();
    } else field += ch;
  }
  if (field !== '' || record.length > 0) endRecord();
  return records;
}

// Заголовки по приоритету: раньше в списке - предпочтительнее. Сравнение точное, без регистра.
const TITLE_HEADERS = [
  'track name',
  'track title',
  'track',
  'title',
  'song name',
  'song',
  'song title',
  'название',
  'название трека',
  'трек',
  'композиция',
  'песня',
  'name',
];
const ARTIST_HEADERS = [
  'artist name(s)',
  'artist name',
  'artist names',
  'artist(s)',
  'artist',
  'artists',
  'исполнитель',
  'исполнители',
  'артист',
  'артисты',
];
const ALBUM_HEADERS = ['album name', 'album title', 'album', 'альбом', 'название альбома'];

function normalizeHeader(cell: string): string {
  return cell
    .replace(INVISIBLE, '')
    .replace(/^["']|["']$/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function findColumn(headers: string[], candidates: string[]): number {
  for (const candidate of candidates) {
    const index = headers.indexOf(candidate);
    if (index >= 0) return index;
  }
  return -1;
}

/** CSV из Exportify/Spotify, TuneMyMusic, Soundiiz и т. п.: колонки определяются по заголовкам. */
export function parseImportCsv(content: string): ImportParseResult {
  const records = parseCsvRecords(content, detectCsvDelimiter(content));
  const header = records[0];
  if (!header) return { items: [], skipped: 0, truncated: false, problem: 'no_header' };
  const headers = header.map(normalizeHeader);
  const titleCol = findColumn(headers, TITLE_HEADERS);
  const artistCol = findColumn(headers, ARTIST_HEADERS);
  if (titleCol < 0 || artistCol < 0) {
    return { items: [], skipped: 0, truncated: false, problem: 'no_header' };
  }
  const albumCol = findColumn(headers, ALBUM_HEADERS);

  const items: ImportItem[] = [];
  let skipped = 0;
  let truncated = false;
  for (const row of records.slice(1)) {
    if (row.every((cell) => cell.trim() === '')) continue;
    // несколько артистов в ячейке (Exportify: «A;B») -> «A, B»
    const artist = (row[artistCol] ?? '').split(';').map(clean).filter(Boolean).join(', ');
    const item = makeItem(artist, row[titleCol] ?? '', albumCol >= 0 ? row[albumCol] : undefined);
    if (!item) {
      skipped += 1;
      continue;
    }
    if (items.length >= IMPORT_MAX_ITEMS) {
      truncated = true;
      break;
    }
    items.push(item);
  }
  return { items, skipped, truncated };
}

export function parseImportContent(source: ImportSourceKind, content: string): ImportParseResult {
  return source === 'csv' ? parseImportCsv(content) : parseImportText(content);
}

// ---------- DTO ----------

export type ImportMatchStatus = 'matched' | 'ambiguous' | 'missing';

export interface ImportMatchResult {
  /** позиция в запросе */
  index: number;
  status: ImportMatchStatus;
  /** `matched`: найденный трек */
  track?: TrackDto;
  /** `ambiguous`: варианты, лучший первым (до 5) */
  candidates?: TrackDto[];
  /** оценка лучшего кандидата 0…1 */
  score: number;
  /** `jamendo-new`: трек найден в Jamendo и импортирован в этом запросе */
  source?: 'jamendo-new' | 'audius-new' | 'deezer-new';
}

export interface ImportMatchMeta {
  total: number;
  matched: number;
  ambiguous: number;
  missing: number;
  jamendo: { enabled: boolean; requests: number };
  /** поиск недостающих в Audius (`lookupExternal`) */
  external: { enabled: boolean; requests: number };
}

export interface ImportParseMeta {
  total: number;
  skipped: number;
  truncated: boolean;
}

export interface ImportLinkResult {
  name: string;
  items: ImportItem[];
}

export interface ImportLinkMeta {
  source: 'deezer' | 'spotify';
  kind: 'playlist' | 'album';
  total: number;
  truncated: boolean;
}

export interface ImportApplyResult {
  playlistId?: number;
  added: number;
  skipped: number;
}

// ---------- схемы тел запросов ----------

const MAX_INT4 = 2_147_483_647;
const utf8Length = (value: string) => new TextEncoder().encode(value).length;

const field = (name: string) =>
  z
    .string({ error: `Поле «${name}» должно быть строкой` })
    .trim()
    .min(1, `Поле «${name}» не может быть пустым`)
    .max(IMPORT_FIELD_MAX, `Поле «${name}» не длиннее ${IMPORT_FIELD_MAX} символов`)
    .refine((v) => !v.includes('\u0000'), 'Значение содержит недопустимые символы');

export const importItemSchema = z.object({
  artist: field('artist'),
  title: field('title'),
  album: field('album').optional(),
});

export const importParseSchema = z.object({
  source: z.enum(['text', 'csv'], { error: 'Допустимые значения source: text, csv' }),
  content: z
    .string({ error: 'Поле «content» должно быть строкой' })
    .min(1, 'Вставьте список или содержимое CSV')
    .refine((v) => utf8Length(v) <= IMPORT_MAX_BYTES, 'Содержимое не должно превышать 1 МБ')
    .refine((v) => !v.includes('\u0000'), 'Содержимое содержит недопустимые символы'),
});
export type ImportParseInput = z.infer<typeof importParseSchema>;

export const importLinkSchema = z.object({
  url: z
    .string({ error: 'Поле «url» должно быть строкой' })
    .trim()
    .min(1, 'Вставьте ссылку')
    .max(2000, 'Ссылка слишком длинная')
    .refine((v) => {
      try {
        new URL(v);
        return true;
      } catch {
        return false;
      }
    }, 'Это не похоже на ссылку'),
});
export type ImportLinkInput = z.infer<typeof importLinkSchema>;

export const importMatchSchema = z.object({
  items: z
    .array(importItemSchema, { error: 'Поле «items» должно быть массивом' })
    .min(1, 'Передайте хотя бы одну позицию')
    .max(IMPORT_MATCH_MAX_ITEMS, `Не более ${IMPORT_MATCH_MAX_ITEMS} позиций за запрос`),
  lookupJamendo: z.boolean({ error: 'Поле «lookupJamendo» должно быть boolean' }).default(false),
  lookupExternal: z.boolean({ error: 'Поле «lookupExternal» должно быть boolean' }).default(false),
});
export type ImportMatchInput = z.infer<typeof importMatchSchema>;

export const importApplySchema = z.object({
  target: z.enum(['playlist', 'likes'], { error: 'Допустимые значения target: playlist, likes' }),
  playlistName: playlistTitleSchema.optional(),
  isPublic: z.boolean({ error: 'Поле «isPublic» должно быть boolean' }).default(false),
  trackIds: z
    .array(
      z
        .number({ error: 'Поле «trackIds» должно содержать целые числа' })
        .int('Поле «trackIds» должно содержать целые числа')
        .min(1, 'Идентификатор должен быть положительным')
        .max(MAX_INT4, 'Идентификатор вне допустимого диапазона'),
      { error: 'Поле «trackIds» должно быть массивом' },
    )
    .min(1, 'Передайте хотя бы один трек')
    .max(IMPORT_APPLY_MAX_TRACKS, `Не более ${IMPORT_APPLY_MAX_TRACKS} треков за запрос`),
});
export type ImportApplyInput = z.infer<typeof importApplySchema>;
