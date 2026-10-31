import type { GeoPlaceDto, HomeZoneDto, MemoryPeriod, NearbyDto } from './types';

export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function inHomeZone(p: { lat: number; lng: number }, zones: readonly HomeZoneDto[]) {
  return zones.some((z) => haversineM(p, z) <= z.radiusM);
}

export const PERIODS: { id: MemoryPeriod; label: string }[] = [
  { id: 'week', label: 'Неделя' },
  { id: 'month', label: 'Месяц' },
  { id: 'year', label: 'Год' },
  { id: 'all', label: 'Всё время' },
];

/** Начало периода (ISO) или undefined для «всё время». */
export function periodFrom(period: MemoryPeriod, now = new Date()): string | undefined {
  const days = { week: 7, month: 30, year: 365, all: 0 }[period];
  if (!days) return undefined;
  const d = new Date(now);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString();
}

/** Подсказку можно показывать не чаще раза в `hours` часов. */
export function shouldCheckHint(lastMs: number | null, nowMs: number, hours: number): boolean {
  if (lastMs === null || !Number.isFinite(lastMs)) return true;
  return nowMs - lastMs >= hours * 3_600_000 || nowMs < lastMs;
}

const MONTH_IN = [
  'январе',
  'феврале',
  'марте',
  'апреле',
  'мае',
  'июне',
  'июле',
  'августе',
  'сентябре',
  'октябре',
  'ноябре',
  'декабре',
];

/** «2026-05» → «в мае». */
export function monthPhrase(month: string): string {
  const m = Number(month.split('-')[1]);
  const name = MONTH_IN[m - 1];
  return name ? `в ${name}` : 'раньше';
}

export function hintText(memory: NearbyDto['memory']): string {
  const titles = memory.tracks
    .slice(0, 3)
    .map((t) => `«${t.title}»`)
    .join(', ');
  return `Ты здесь уже был: ${monthPhrase(memory.month)} тут играло ${titles}.`;
}

export function placeLabel(p: Pick<GeoPlaceDto, 'lat' | 'lng'>): string {
  return `Место ${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`;
}
