import type { RepeatMode } from './types';

/** Индекс следующего трека или null, если очередь закончилась (repeat = off). */
export function getNextIndex(index: number, length: number, repeat: RepeatMode): number | null {
  if (length <= 0) return null;
  if (index + 1 < length) return index + 1;
  return repeat === 'off' ? null : 0;
}

/** Индекс предыдущего трека; на первом — последний при repeat=all, иначе тот же (рестарт). */
export function getPrevIndex(index: number, length: number, repeat: RepeatMode): number {
  if (index > 0) return index - 1;
  return repeat === 'all' && length > 0 ? length - 1 : 0;
}

/** Fisher–Yates; возвращает новый массив. */
export function shuffleArray<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}
