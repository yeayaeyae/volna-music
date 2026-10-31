import { transliterateCyrillic } from './translit.js';

/**
 * Нормализация и сравнение строк для подбора треков при переносе музыки
 * (docs/API.md, раздел Import, «Как подбирается»). Чистые функции, без БД.
 */

const COMBINING = /[̀-ͯ]/g;
const BRACKETS = /[([{][^)\]}]*[)\]}]/g;
/** «feat. X», «ft. X», «featuring X», «при уч. X» и всё после них. */
const FEAT_TAIL = /(?:^|[\s([{])(?:feat|ft|featuring|при\s+уч|при\s+участии)\.?(?=[\s)\]}]|$).*$/i;
const VERSION_WORDS =
  'remaster(?:ed)?|remix(?:ed)?|live|edit|version|mono|stereo|deluxe|bonus|acoustic|instrumental|radio|' +
  'extended|original mix|demo|cover|single|explicit|clean|remake|rework|reprise|session|mix|ремикс|' +
  'ремастер|версия|концерт';
/** « - Remastered 2011», « - Radio Edit», « - Live at …» после тире. */
const VERSION_TAIL = new RegExp(
  `\\s+[-–—]\\s+[^-–—]*?(?<![\\p{L}\\p{N}])(?:${VERSION_WORDS})(?![\\p{L}\\p{N}]).*$`,
  'iu',
);

function basic(text: string): string {
  return text
    .normalize('NFKD')
    .replace(COMBINING, '') // убирает диакритику, а заодно превращает ё -> е, й -> и
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Основная форма названия/имени: без регистра, диакритики, ё/е, без скобок, `feat.` и пометок
 * версии. Если после очистки ничего не осталось («(Intro)»), возвращается базовая форма.
 */
export function normalizeForMatch(text: string): string {
  let s = text.normalize('NFKC');
  s = s.replace(FEAT_TAIL, '');
  for (let i = 0; i < 3; i++) s = s.replace(BRACKETS, ' ');
  s = s.replace(/[([{].*$/, ''); // незакрытая скобка
  s = s.replace(VERSION_TAIL, '');
  const result = basic(s);
  return result !== '' ? result : basic(text);
}

/** Латинская форма: транслитерация кириллицы и сглаживание частых расхождений написания. */
export function latinForm(normalized: string): string {
  const latin = transliterateCyrillic(normalized) ?? normalized;
  return latin
    .replace(/kh/g, 'h')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/[yj]/g, 'i')
    .replace(/w/g, 'v')
    .replace(/x/g, 'ks')
    .replace(/(.)\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function levenshtein(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  if (x.length === 0) return y.length;
  if (y.length === 0) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const row = [i];
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = row;
  }
  return prev[y.length]!;
}

function ratio(a: string, b: string): number {
  const max = Math.max([...a].length, [...b].length);
  return max === 0 ? 1 : 1 - levenshtein(a, b) / max;
}

const sortTokens = (s: string) => s.split(' ').sort().join(' ');

function tokenSubset(a: string, b: string): boolean {
  const ta = a.split(' ');
  const tb = b.split(' ');
  const [small, large] = ta.length <= tb.length ? [ta, new Set(tb)] : [tb, new Set(ta)];
  return small.length > 0 && small.join('').length >= 4 && small.every((t) => large.has(t));
}

/**
 * Похожесть двух нормализованных строк 0…1: 1 при равенстве, иначе максимум из доли совпадения
 * по Левенштейну и той же доли для слов, отсортированных по алфавиту. `subset` (для имён артистов):
 * если слова одной строки целиком входят в другую - не ниже 0.85.
 */
export function similarity(a: string, b: string, subset = false): number {
  if (a === '' || b === '') return 0;
  if (a === b) return 1;
  let s = Math.max(ratio(a, b), ratio(sortTokens(a), sortTokens(b)));
  if (subset && tokenSubset(a, b)) s = Math.max(s, 0.85);
  return s;
}

/** Похожесть в обычной и в латинской форме; лучшая. Входы - уже нормализованные строки. */
export function similarityAny(a: string, b: string, subset = false): number {
  return Math.max(similarity(a, b, subset), similarity(latinForm(a), latinForm(b), subset));
}

const ARTIST_SPLIT =
  /\s*(?:,|;|\/|\+|×|&|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|\band\b|(?<=\s)и(?=\s)|\bx\b|при\s+уч\.?|при\s+участии)\s*/i;

/**
 * Имена артиста из строки позиции: сама строка целиком и её части по `,` `;` `&` `feat.` ` x ` и т. п.
 * (все в нормализованном виде, без пустых и повторов).
 */
export function artistForms(raw: string): string[] {
  const forms = new Set<string>();
  const whole = normalizeForMatch(raw.replace(FEAT_TAIL, ''));
  if (whole) forms.add(whole);
  for (const part of raw.split(ARTIST_SPLIT)) {
    const n = normalizeForMatch(part);
    if (n) forms.add(n);
  }
  return [...forms];
}

/** Первое «чистое» имя артиста (для запроса к Jamendo): без `feat.` и соавторов. */
export function primaryArtistName(raw: string): string {
  const first = raw.split(ARTIST_SPLIT)[0]?.trim() ?? raw.trim();
  return first || raw.trim();
}

/** Название для поиска: без скобок, `feat.` и пометок версии, с сохранением регистра и ё. */
export function cleanTitleForSearch(title: string): string {
  let s = title.normalize('NFKC').replace(FEAT_TAIL, '');
  for (let i = 0; i < 3; i++) s = s.replace(BRACKETS, ' ');
  s = s.replace(/[([{].*$/, '').replace(VERSION_TAIL, '');
  const cleaned = s.replace(/\s+/g, ' ').trim();
  return cleaned !== '' ? cleaned : title.trim();
}

export interface MatchThresholds {
  /** matched: похожесть названия не ниже */
  matchedTitle: number;
  /** matched: похожесть артиста не ниже */
  matchedArtist: number;
  /** ambiguous: минимальные значения для кандидата */
  ambiguousTitle: number;
  ambiguousArtist: number;
  /** весы итоговой оценки */
  titleWeight: number;
  artistWeight: number;
}

export const MATCH_THRESHOLDS: MatchThresholds = {
  matchedTitle: 0.85,
  matchedArtist: 0.8,
  ambiguousTitle: 0.6,
  ambiguousArtist: 0.5,
  titleWeight: 0.55,
  artistWeight: 0.45,
};

export interface CandidateScore {
  title: number;
  artist: number;
  score: number;
}

/** Оценка пары «позиция списка» - «кандидат»: названия и лучшая пара имён артистов. */
export function scoreCandidate(
  item: { artist: string; title: string },
  candidate: { title: string; artists: string[] },
  t: MatchThresholds = MATCH_THRESHOLDS,
): CandidateScore {
  const title = similarityAny(normalizeForMatch(item.title), normalizeForMatch(candidate.title));
  const wanted = artistForms(item.artist);
  const have = candidate.artists.flatMap((name) => artistForms(name));
  let artist = 0;
  for (const w of wanted)
    for (const h of have) artist = Math.max(artist, similarityAny(w, h, true));
  return { title, artist, score: t.titleWeight * title + t.artistWeight * artist };
}

export type MatchClass = 'matched' | 'ambiguous' | 'missing';

export function classifyScore(
  s: CandidateScore,
  t: MatchThresholds = MATCH_THRESHOLDS,
): MatchClass {
  if (s.title >= t.matchedTitle && s.artist >= t.matchedArtist) return 'matched';
  if (s.title >= t.ambiguousTitle && s.artist >= t.ambiguousArtist) return 'ambiguous';
  return 'missing';
}
