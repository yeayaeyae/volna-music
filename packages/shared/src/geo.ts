import { z } from 'zod';

// Гео-память (контракт: docs/API.md, раздел «Гео-память»; правила: docs/FEATURE_SOUNDTRACK.md).

export const GEO_CONSENT_VERSION = '2026-11-01';
export const GEO_PRECISIONS = ['precise', 'approx'] as const;
export type GeoPrecision = (typeof GEO_PRECISIONS)[number];
export const GEO_PRECISION_LENGTH: Record<GeoPrecision, number> = { precise: 7, approx: 6 };
export const GEO_MAX_ACCURACY_M = 2000;
export const GEO_MAX_HOME_ZONES = 5;
export const GEO_MAX_PLACES = 300;

const B32 = '0123456789bcdefghjkmnpqrstuvwxyz';

export const latSchema = z.number({ error: 'lat: число −90…90' }).min(-90).max(90);
export const lngSchema = z.number({ error: 'lng: число −180…180' }).min(-180).max(180);

export const geoPointSchema = z
  .object({
    lat: latSchema,
    lng: lngSchema,
    accuracy: z.number().min(0).max(10_000).optional(),
  })
  .strict();
export type GeoPoint = z.infer<typeof geoPointSchema>;

export const homeZoneSchema = z
  .object({ lat: latSchema, lng: lngSchema, radiusM: z.number().int().min(200).max(1000) })
  .strict();

export const geoSettingsBodySchema = z
  .object({
    enabled: z.boolean(),
    precision: z.enum(GEO_PRECISIONS),
    consentVersion: z.string().max(32).optional(),
    homeZones: z.array(homeZoneSchema).max(GEO_MAX_HOME_ZONES).default([]),
  })
  .strict();
export type GeoSettingsBody = z.infer<typeof geoSettingsBodySchema>;

const num = (name: string) =>
  z.coerce.number({ error: `${name}: должно быть числом` });
const optDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Неверная дата')
  .optional();

export const geoBboxSchema = z.string().transform((v, ctx) => {
  const p = v.split(',');
  const n = p.length === 4 && p.every((x) => x.trim() !== '') ? p.map(Number) : [];
  const [minLng, minLat, maxLng, maxLat] = n as [number, number, number, number];
  if (
    n.length !== 4 ||
    n.some((x) => !Number.isFinite(x)) ||
    minLat < -90 || maxLat > 90 || minLng < -180 || maxLng > 180 ||
    minLat > maxLat || minLng > maxLng || maxLng - minLng > 180
  ) {
    ctx.addIssue({ code: 'custom', message: 'bbox: minLng,minLat,maxLng,maxLat' });
    return z.NEVER;
  }
  return { minLng, minLat, maxLng, maxLat };
});

export const geoMemoryQuerySchema = z.object({
  bbox: geoBboxSchema,
  zoom: z.coerce.number().int().min(1).max(19).default(10),
  from: optDate,
  to: optDate,
});

export const geoPlaceQuerySchema = z.object({
  geohash: z.string().regex(/^[0-9b-hjkmnp-z]{1,7}$/, 'geohash: 1…7 символов'),
  from: optDate,
  to: optDate,
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const geoNearbyQuerySchema = z.object({ lat: num('lat').pipe(latSchema), lng: num('lng').pipe(lngSchema) });

export interface GeoHomeZoneDto { lat: number; lng: number; radiusM: number }
export interface GeoSettingsDto {
  enabled: boolean;
  precision: GeoPrecision;
  consentVersion: string | null;
  consentAt: string | null;
  homeZones: GeoHomeZoneDto[];
  currentConsentVersion: string;
}
export interface GeoPlaceDto {
  geohash: string;
  lat: number;
  lng: number;
  listenCount: number;
  trackCount: number;
  lastListenedAt: string;
  topTracks: { id: number; title: string; artistName: string; count: number }[];
}

/** Длина geohash-префикса по зуму карты. */
export function prefixLengthForZoom(zoom: number): number {
  return zoom <= 9 ? 4 : zoom <= 12 ? 5 : zoom <= 14 ? 6 : 7;
}

export function geohashEncode(lat: number, lng: number, length: number): string {
  const latR: [number, number] = [-90, 90];
  const lngR: [number, number] = [-180, 180];
  let hash = '';
  let bits = 0;
  let ch = 0;
  let even = true;
  while (hash.length < length) {
    const r = even ? lngR : latR;
    const v = even ? lng : lat;
    const mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch = (ch << 1) | 1; r[0] = mid; } else { ch <<= 1; r[1] = mid; }
    even = !even;
    if (++bits === 5) { hash += B32[ch]; bits = 0; ch = 0; }
  }
  return hash;
}

/** Границы и центр ячейки. */
export function geohashDecode(hash: string): { lat: number; lng: number; latErr: number; lngErr: number } {
  const latR: [number, number] = [-90, 90];
  const lngR: [number, number] = [-180, 180];
  let even = true;
  for (const c of hash) {
    const idx = B32.indexOf(c);
    for (let b = 4; b >= 0; b--) {
      const r = even ? lngR : latR;
      const mid = (r[0] + r[1]) / 2;
      if ((idx >> b) & 1) r[0] = mid; else r[1] = mid;
      even = !even;
    }
  }
  return {
    lat: (latR[0] + latR[1]) / 2,
    lng: (lngR[0] + lngR[1]) / 2,
    latErr: (latR[1] - latR[0]) / 2,
    lngErr: (lngR[1] - lngR[0]) / 2,
  };
}

/** Центр ячейки (округление до 6 знаков), в который огрубляются координаты. */
export function coarsen(lat: number, lng: number, length: number) {
  const hash = geohashEncode(lat, lng, length);
  const c = geohashDecode(hash);
  return { geohash: hash, lat: Number(c.lat.toFixed(6)), lng: Number(c.lng.toFixed(6)) };
}

/** Ячейка и 8 соседей. */
export function geohashWithNeighbors(lat: number, lng: number, length: number): string[] {
  const c = geohashDecode(geohashEncode(lat, lng, length));
  const set = new Set<string>();
  for (const dy of [-1, 0, 1]) {
    for (const dx of [-1, 0, 1]) {
      const la = c.lat + dy * 2 * c.latErr;
      if (la < -90 || la > 90) continue;
      let lo = c.lng + dx * 2 * c.lngErr;
      if (lo > 180) lo -= 360;
      if (lo < -180) lo += 360;
      set.add(geohashEncode(la, lo, length));
    }
  }
  return [...set];
}

export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(r(bLat - aLat) / 2) ** 2 +
    Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(h));
}
