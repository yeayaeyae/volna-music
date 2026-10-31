import type { GalaxyEdge, GalaxyLayout, GalaxyStar } from './types';

/** FNV-1a, 32 бита. */
export function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: детерминированный генератор по зерну. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ARTIST_RADIUS_MAX = 400;
const GOLDEN_ANGLE = 2.399963229728653;
const SPRING_ITER = 40;
const SPRING_REST = 40;
const SPRING_K = 0.05;
const MAX_SHIFT = 60;
const MIN_STAR_DIST = 6;

/** Радиус облака жанра: растёт как корень от числа звёзд, не зависит от размера всей коллекции. */
const cloudRadius = (count: number) => Math.min(ARTIST_RADIUS_MAX, 70 + 14 * Math.sqrt(count));

/** Созвездия по спирали (золотой угол) в порядке slug: заметно разнесены при любом числе звёзд. */
function genreCenters(counts: Map<string, number>): Map<string, [number, number]> {
  const sorted = [...counts.keys()].sort();
  let maxR = 0;
  for (const c of counts.values()) maxR = Math.max(maxR, cloudRadius(c));
  const step = maxR * 2 + 140;
  return new Map(
    sorted.map((slug, i) => {
      const r = step * Math.sqrt(i + 0.5);
      const ang = i * GOLDEN_ANGLE + (fnv1a('g0') % 628) / 100;
      return [slug, [Math.cos(ang) * r, Math.sin(ang) * r] as [number, number]];
    }),
  );
}

/**
 * Детерминированная раскладка (docs/FEATURE_SOUNDTRACK.md §3.2). Чистая функция: без Math.random,
 * результат зависит только от входных данных. Выполняется в Web Worker.
 */
export function computeLayout(
  stars: readonly GalaxyStar[],
  edges: readonly GalaxyEdge[],
): GalaxyLayout {
  const n = stars.length;
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  if (n === 0) {
    return {
      xs,
      ys,
      constellationCenters: [],
      nebulae: [],
      bounds: { minX: -1, minY: -1, maxX: 1, maxY: 1 },
    };
  }

  // артист -> жанр с наибольшим числом его звёзд (ничья — по slug)
  const perArtist = new Map<number, Map<string, number>>();
  for (const s of stars) {
    let m = perArtist.get(s.artistId);
    if (!m) perArtist.set(s.artistId, (m = new Map()));
    m.set(s.primaryGenre, (m.get(s.primaryGenre) ?? 0) + 1);
  }
  const artistGenre = new Map<number, string>();
  for (const [id, m] of perArtist) {
    let best = '';
    let bestN = -1;
    for (const [g, c] of [...m].sort((p, q) => (p[0] < q[0] ? -1 : 1))) {
      if (c > bestN) {
        best = g;
        bestN = c;
      }
    }
    artistGenre.set(id, best);
  }

  const genreCount = new Map<string, number>();
  for (const s of stars) {
    const g = artistGenre.get(s.artistId)!;
    genreCount.set(g, (genreCount.get(g) ?? 0) + 1);
  }
  const centers = genreCenters(genreCount);
  const artistCenter = new Map<number, [number, number]>();
  for (const [id, g] of artistGenre) {
    const rnd = mulberry32(fnv1a(`a:${id}`));
    const ang = 2 * Math.PI * rnd();
    const rad = cloudRadius(genreCount.get(g)!) * Math.sqrt(rnd());
    const c = centers.get(g)!;
    artistCenter.set(id, [c[0] + Math.cos(ang) * rad, c[1] + Math.sin(ang) * rad]);
  }

  const bx = new Float64Array(n);
  const by = new Float64Array(n);
  const index = new Map<number, number>();
  stars.forEach((s, i) => {
    index.set(s.trackId, i);
    const rnd = mulberry32(fnv1a(`t:${s.trackId}`));
    const c = artistCenter.get(s.artistId)!;
    const r = 15 + 45 * rnd();
    const ang = 2 * Math.PI * rnd();
    bx[i] = c[0] + Math.cos(ang) * r;
    by[i] = c[1] + Math.sin(ang) * r;
  });

  // ограниченное сближение по рёбрам
  const px = Float64Array.from(bx);
  const py = Float64Array.from(by);
  const pairs: [number, number][] = [];
  for (const e of edges) {
    const a = index.get(e.a);
    const b = index.get(e.b);
    if (a !== undefined && b !== undefined && a !== b) pairs.push([a, b]);
  }
  for (let it = 0; it < SPRING_ITER && pairs.length > 0; it++) {
    for (const [a, b] of pairs) {
      const dx = px[b]! - px[a]!;
      const dy = py[b]! - py[a]!;
      const d = Math.hypot(dx, dy);
      if (d < 1e-6) continue;
      const f = ((d - SPRING_REST) * SPRING_K) / d;
      px[a] = px[a]! + dx * f;
      py[a] = py[a]! + dy * f;
      px[b] = px[b]! - dx * f;
      py[b] = py[b]! - dy * f;
    }
    for (let i = 0; i < n; i++) {
      const ox = px[i]! - bx[i]!;
      const oy = py[i]! - by[i]!;
      const od = Math.hypot(ox, oy);
      if (od > MAX_SHIFT) {
        px[i] = bx[i]! + (ox / od) * MAX_SHIFT;
        py[i] = by[i]! + (oy / od) * MAX_SHIFT;
      }
    }
  }

  // разведение наложений через сетку
  for (let pass = 0; pass < 2; pass++) {
    const grid = new Map<number, number[]>();
    const key = (cx: number, cy: number) => cx * 73856093 + cy * 19349663;
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(px[i]! / MIN_STAR_DIST);
      const cy = Math.floor(py[i]! / MIN_STAR_DIST);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const cell = grid.get(key(cx + ox, cy + oy));
          if (!cell) continue;
          for (const j of cell) {
            const dx = px[i]! - px[j]!;
            const dy = py[i]! - py[j]!;
            const d = Math.hypot(dx, dy);
            if (d >= MIN_STAR_DIST) continue;
            const ux = d < 1e-6 ? Math.cos(i) : dx / d;
            const uy = d < 1e-6 ? Math.sin(i) : dy / d;
            const push = (MIN_STAR_DIST - d) / 2 + 0.01;
            px[i] = px[i]! + ux * push;
            py[i] = py[i]! + uy * push;
            px[j] = px[j]! - ux * push;
            py[j] = py[j]! - uy * push;
          }
        }
      }
      const k = key(cx, cy);
      const cell = grid.get(k);
      if (cell) cell.push(i);
      else grid.set(k, [i]);
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const cSum = new Map<string, [number, number, number]>();
  const cIdx = new Map<string, number[]>();
  const pSum = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    xs[i] = px[i]!;
    ys[i] = py[i]!;
    minX = Math.min(minX, xs[i]!);
    maxX = Math.max(maxX, xs[i]!);
    minY = Math.min(minY, ys[i]!);
    maxY = Math.max(maxY, ys[i]!);
    const s = stars[i]!;
    const c = cSum.get(s.constellationId) ?? [0, 0, 0];
    c[0] += xs[i]!;
    c[1] += ys[i]!;
    c[2] += 1;
    cSum.set(s.constellationId, c);
    (cIdx.get(s.constellationId) ?? cIdx.set(s.constellationId, []).get(s.constellationId)!).push(
      i,
    );
    for (const pid of s.playlistIds) {
      const list = pSum.get(pid);
      if (list) list.push(i);
      else pSum.set(pid, [i]);
    }
  }

  const constellationCenters = [...cSum]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([id, c]) => {
      const x = c[0] / c[2];
      const y = c[1] / c[2];
      let r = 0;
      for (const i of cIdx.get(id)!) r = Math.max(r, Math.hypot(xs[i]! - x, ys[i]! - y));
      return { id, x, y, r: r + 50 };
    });

  const nebulae = [...pSum]
    .sort((a, b) => a[0] - b[0])
    .map(([playlistId, idx]) => {
      let cx = 0;
      let cy = 0;
      for (const i of idx) {
        cx += xs[i]!;
        cy += ys[i]!;
      }
      cx /= idx.length;
      cy /= idx.length;
      let r = 0;
      for (const i of idx) r = Math.max(r, Math.hypot(xs[i]! - cx, ys[i]! - cy));
      return { playlistId, x: cx, y: cy, r: Math.min(400, r + 40) };
    });

  return { xs, ys, constellationCenters, nebulae, bounds: { minX, minY, maxX, maxY } };
}
