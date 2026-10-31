import { fnv1a } from './layout';
import type { GalaxyData, GalaxyEdge, GalaxyStar } from './types';

// ---------- сетка для hit-test ----------

export class StarGrid {
  private cells = new Map<number, number[]>();
  constructor(
    private xs: ArrayLike<number>,
    private ys: ArrayLike<number>,
    private cell = 40,
  ) {
    for (let i = 0; i < xs.length; i++) {
      const k = this.key(Math.floor(xs[i]! / cell), Math.floor(ys[i]! / cell));
      const list = this.cells.get(k);
      if (list) list.push(i);
      else this.cells.set(k, [i]);
    }
  }
  private key(cx: number, cy: number) {
    return cx * 73856093 + cy * 19349663;
  }
  /** Индекс ближайшей звезды в радиусе `radius` (мировые единицы) или -1. */
  hit(x: number, y: number, radius: number): number {
    const c = this.cell;
    const x0 = Math.floor((x - radius) / c);
    const x1 = Math.floor((x + radius) / c);
    const y0 = Math.floor((y - radius) / c);
    const y1 = Math.floor((y + radius) / c);
    let best = -1;
    let bestD = radius * radius;
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const list = this.cells.get(this.key(cx, cy));
        if (!list) continue;
        for (const i of list) {
          const dx = this.xs[i]! - x;
          const dy = this.ys[i]! - y;
          const d = dx * dx + dy * dy;
          if (d < bestD || (d === bestD && best >= 0 && i < best)) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    return best;
  }
}

// ---------- упрощение для телефонов ----------

export const MAX_STARS_DESKTOP = 5000;
export const MAX_STARS_PHONE = 1500;

const priority = (s: GalaxyStar) => s.listens * 2 + (s.liked ? 3 : 0);

/** Оставляет не более `max` звёзд по приоритету (прослушивания, лайк); порядок исходного списка сохраняется. */
export function limitGalaxy(data: GalaxyData, max: number): GalaxyData {
  if (data.stars.length <= max) return data;
  const keep = [...data.stars]
    .sort((a, b) => priority(b) - priority(a) || a.trackId - b.trackId)
    .slice(0, max);
  const ids = new Set(keep.map((s) => s.trackId));
  return {
    ...data,
    stars: data.stars.filter((s) => ids.has(s.trackId)),
    edges: data.edges.filter((e) => ids.has(e.a) && ids.has(e.b)),
  };
}

export function isGalaxyEmpty(data: Pick<GalaxyData, 'stars'> | undefined): boolean {
  return !data || data.stars.length === 0;
}

// ---------- маршрут «Полёта» ----------

const DAY = 86_400_000;

/**
 * Маршрут по соседним звёздам: сначала через рёбра (по весу), затем то же созвездие
 * (ближайшие), затем ближайшие вообще. Слушанные за последние 24 ч пропускаются, пока есть альтернативы.
 * Детерминирован. Возвращает индексы звёзд, начиная со стартовой.
 */
export function planRoute(
  stars: readonly GalaxyStar[],
  edges: readonly GalaxyEdge[],
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  start: number,
  length: number,
  now: number,
): number[] {
  if (start < 0 || start >= stars.length) return [];
  const idx = new Map(stars.map((s, i) => [s.trackId, i]));
  const adj = new Map<number, { to: number; w: number }[]>();
  for (const e of edges) {
    const a = idx.get(e.a);
    const b = idx.get(e.b);
    if (a === undefined || b === undefined) continue;
    (adj.get(a) ?? adj.set(a, []).get(a)!).push({ to: b, w: e.weight });
    (adj.get(b) ?? adj.set(b, []).get(b)!).push({ to: a, w: e.weight });
  }
  for (const list of adj.values()) list.sort((p, q) => q.w - p.w || p.to - q.to);

  const recent = (i: number) => {
    const t = stars[i]!.lastListenedAt;
    return t !== null && now - Date.parse(t) < DAY;
  };
  const dist = (a: number, b: number) => Math.hypot(xs[a]! - xs[b]!, ys[a]! - ys[b]!);
  const route = [start];
  const seen = new Set(route);
  const max = Math.min(length, stars.length);

  const nearest = (from: number, pool: Iterable<number>, skipRecent: boolean) => {
    let best = -1;
    let bd = Infinity;
    for (const i of pool) {
      if (seen.has(i) || (skipRecent && recent(i))) continue;
      const d = dist(from, i);
      if (d < bd || (d === bd && i < best)) {
        bd = d;
        best = i;
      }
    }
    return best;
  };

  while (route.length < max) {
    const cur = route[route.length - 1]!;
    const nb = adj.get(cur) ?? [];
    let next = nb.find((n) => !seen.has(n.to) && !recent(n.to))?.to ?? -1;
    if (next < 0) {
      const same: number[] = [];
      stars.forEach((s, i) => {
        if (s.constellationId === stars[cur]!.constellationId) same.push(i);
      });
      next = nearest(cur, same, true);
    }
    if (next < 0) next = nearest(cur, stars.keys(), true);
    if (next < 0) next = nb.find((n) => !seen.has(n.to))?.to ?? -1;
    if (next < 0) next = nearest(cur, stars.keys(), false);
    if (next < 0) break;
    route.push(next);
    seen.add(next);
  }
  return route;
}

/** Самая яркая звезда: больше прослушиваний, затем лайк, затем меньший trackId. */
export function brightestIndex(stars: readonly GalaxyStar[]): number {
  let best = -1;
  stars.forEach((s, i) => {
    if (best < 0) return void (best = i);
    const b = stars[best]!;
    if (
      s.listens > b.listens ||
      (s.listens === b.listens &&
        ((s.liked && !b.liked) || (s.liked === b.liked && s.trackId < b.trackId)))
    )
      best = i;
  });
  return best;
}

// ---------- поиск ----------

export function searchStars(stars: readonly GalaxyStar[], query: string, limit = 8): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: number[] = [];
  for (let i = 0; i < stars.length && out.length < limit; i++) {
    const s = stars[i]!;
    if (s.title.toLowerCase().includes(q) || s.artistName.toLowerCase().includes(q)) out.push(i);
  }
  return out;
}

// ---------- визуальные параметры ----------

const GENRE_COLORS: Record<string, string> = {
  rock: '#ff5a4d',
  pop: '#ff5fb8',
  electronic: '#22d3ff',
  hiphop: '#ffa11f',
  jazz: '#ffd426',
  classical: '#c9a6ff',
  metal: '#a9b8d0',
  folk: '#7ddc3c',
  indie: '#2fe6b0',
  rnb: '#e63e8f',
  ambient: '#5b8cff',
  dance: '#a55cff',
  reggae: '#3fd35a',
  blues: '#3d6bff',
  country: '#e8934a',
  other: '#9aa4c4',
};

function hslToHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** Всегда #rrggbb: неизвестный жанр получает насыщенный оттенок из хэша slug. */
export function genreColor(slug: string): string {
  return GENRE_COLORS[slug] ?? hslToHex(fnv1a(slug) % 360, 0.85, 0.6);
}

export function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

export function sizeBucket(listens: number): number {
  if (listens <= 0) return 0;
  return Math.min(5, Math.floor(Math.log2(listens + 1)));
}

export type Recency = 'burning' | 'weak' | 'steady' | 'dim';

export function recencyOf(lastListenedAt: string | null, now: number): Recency {
  if (!lastListenedAt) return 'dim';
  const age = now - Date.parse(lastListenedAt);
  if (age < DAY) return 'burning';
  if (age < 7 * DAY + DAY) return 'weak';
  if (age <= 30 * DAY) return 'steady';
  return 'dim';
}

/** Яркость-корзина 0..2: по прослушиваниям, давние звёзды тусклые. */
export function brightnessLevel(star: GalaxyStar, now: number): 0 | 1 | 2 {
  if (recencyOf(star.lastListenedAt, now) === 'dim') return 0;
  return star.listens >= 5 ? 2 : 1;
}
