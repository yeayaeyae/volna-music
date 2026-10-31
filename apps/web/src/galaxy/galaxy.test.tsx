import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { GalaxyGuest } from '../pages/GalaxyPage';
import { GalaxyEmpty } from './GalaxyEmpty';
import { computeLayout } from './layout';
import {
  brightestIndex,
  isGalaxyEmpty,
  limitGalaxy,
  planRoute,
  searchStars,
  StarGrid,
} from './logic';
import type { GalaxyData, GalaxyStar } from './types';

const NOW = Date.parse('2026-10-28T10:00:00Z');

function star(id: number, over: Partial<GalaxyStar> = {}): GalaxyStar {
  return {
    trackId: id,
    title: `Трек ${id}`,
    artistId: 1 + (id % 3),
    artistName: `Артист ${1 + (id % 3)}`,
    primaryGenre: id % 2 ? 'rock' : 'jazz',
    listens: id,
    lastListenedAt: null,
    liked: false,
    playlistIds: [],
    coverUrl: null,
    constellationId: id % 2 ? 'rock-1' : 'jazz-1',
    ...over,
  };
}

const stars = Array.from({ length: 30 }, (_, i) => star(i + 1));
const edges = [
  { a: 1, b: 3, weight: 4, kind: 'listen' },
  { a: 3, b: 5, weight: 3, kind: 'listen' },
  { a: 1, b: 2, weight: 2, kind: 'listen' },
];

describe('раскладка', () => {
  it('детерминирована и не зависит от порядка вызовов', () => {
    const a = computeLayout(stars, edges);
    const b = computeLayout(stars, edges);
    expect(Array.from(a.xs)).toEqual(Array.from(b.xs));
    expect(Array.from(a.ys)).toEqual(Array.from(b.ys));
    expect(a.xs.every(Number.isFinite)).toBe(true);
  });

  it('держит минимальное расстояние между звёздами', () => {
    const l = computeLayout(stars, edges);
    let min = Infinity;
    for (let i = 0; i < stars.length; i++)
      for (let j = i + 1; j < stars.length; j++)
        min = Math.min(min, Math.hypot(l.xs[i]! - l.xs[j]!, l.ys[i]! - l.ys[j]!));
    expect(min).toBeGreaterThan(4);
  });

  it('пустой ввод не падает', () => {
    expect(computeLayout([], []).xs.length).toBe(0);
  });
});

describe('hit-test', () => {
  const xs = [0, 100, 105];
  const ys = [0, 0, 0];
  const grid = new StarGrid(xs, ys, 40);
  it('находит ближайшую звезду в радиусе', () => {
    expect(grid.hit(2, 1, 10)).toBe(0);
    expect(grid.hit(103, 0, 10)).toBe(2);
  });
  it('мимо — минус один', () => {
    expect(grid.hit(50, 50, 10)).toBe(-1);
  });
});

describe('маршрут полёта', () => {
  const l = computeLayout(stars, edges);
  it('сначала идёт по рёбрам, без повторов', () => {
    const start = stars.findIndex((s) => s.trackId === 1);
    const route = planRoute(stars, edges, l.xs, l.ys, start, 10, NOW).map((i) => stars[i]!.trackId);
    expect(route.slice(0, 3)).toEqual([1, 3, 5]);
    expect(new Set(route).size).toBe(route.length);
    expect(route).toHaveLength(10);
  });
  it('пропускает слушанные за сутки, пока есть выбор', () => {
    const fresh = stars.map((s) =>
      s.trackId === 3 ? { ...s, lastListenedAt: '2026-10-28T09:00:00Z' } : s,
    );
    const route = planRoute(fresh, edges, l.xs, l.ys, 0, 5, NOW).map((i) => fresh[i]!.trackId);
    expect(route[1]).not.toBe(3);
  });
  it('детерминирован', () => {
    expect(planRoute(stars, edges, l.xs, l.ys, 0, 8, NOW)).toEqual(
      planRoute(stars, edges, l.xs, l.ys, 0, 8, NOW),
    );
  });
});

describe('прочая логика', () => {
  it('limitGalaxy оставляет самые прослушиваемые вместе с их рёбрами', () => {
    const data: GalaxyData = {
      stars,
      edges,
      constellations: [],
    };
    const small = limitGalaxy(data, 5);
    expect(small.stars).toHaveLength(5);
    expect(small.stars.every((s) => s.trackId >= 26)).toBe(true);
    expect(small.edges).toHaveLength(0);
  });
  it('поиск по названию и артисту', () => {
    expect(searchStars(stars, 'трек 12')).toHaveLength(1);
    expect(searchStars(stars, '')).toEqual([]);
  });
  it('самая яркая звезда', () => {
    expect(stars[brightestIndex(stars)]!.trackId).toBe(30);
  });
});

describe('пустое состояние и гость', () => {
  it('isGalaxyEmpty', () => {
    expect(isGalaxyEmpty({ stars: [] })).toBe(true);
    expect(isGalaxyEmpty(undefined)).toBe(true);
    expect(isGalaxyEmpty({ stars })).toBe(false);
  });
  it('пустое небо показывает подсказку', () => {
    render(<GalaxyEmpty />);
    expect(screen.getByText('Лайкайте и слушайте — здесь зажгутся звёзды.')).toBeTruthy();
  });
  it('гость видит приглашение войти', () => {
    render(
      <MemoryRouter>
        <GalaxyGuest />
      </MemoryRouter>,
    );
    expect(screen.getByText('Войдите, чтобы увидеть свою галактику')).toBeTruthy();
  });
});
