import { queryOptions } from '@tanstack/react-query';
import { apiFetch, apiRequest } from '../api/client';
import type {
  GeoPlaceDto,
  GeoPlaceTrackDto,
  GeoPrecision,
  GeoSettingsDto,
  HomeZoneDto,
  NearbyDto,
} from './types';

const BASE = '/me/geo-memory';

export const geoSettingsQuery = () =>
  queryOptions({
    queryKey: ['me', 'geo', 'settings'],
    queryFn: async () => (await apiRequest<GeoSettingsDto>(`${BASE}/settings`)).data,
    staleTime: 60_000,
    retry: false,
  });

export interface GeoSettingsInput {
  enabled: boolean;
  precision: GeoPrecision;
  consentVersion?: string;
  homeZones: HomeZoneDto[];
}

export async function putGeoSettings(input: GeoSettingsInput) {
  return (await apiRequest<GeoSettingsDto>(`${BASE}/settings`, { method: 'PUT', json: input }))
    .data;
}

/** Выключает гео-память и стирает всё (зоны, согласие, записи). */
export async function deleteGeoMemory(): Promise<void> {
  const res = await apiFetch(BASE, { method: 'DELETE' });
  if (!res.ok) throw new Error(`DELETE ${res.status}`);
}

export interface PlacesParams {
  bbox: string;
  zoom: number;
  from?: string;
}

export async function fetchPlaces(p: PlacesParams): Promise<GeoPlaceDto[]> {
  const qs = new URLSearchParams({ bbox: p.bbox, zoom: String(p.zoom) });
  if (p.from) qs.set('from', p.from);
  return (await apiRequest<{ places: GeoPlaceDto[] }>(`${BASE}?${qs}`)).data.places;
}

/** Две половины мира: для стартового обзора «центр по данным». */
const WORLD = ['-179.9,-85,0,85', '0,-85,179.9,85'] as const;

export const overviewQuery = (from?: string) =>
  queryOptions({
    queryKey: ['me', 'geo', 'overview', from ?? 'all'],
    queryFn: async () => {
      const parts = await Promise.all(WORLD.map((bbox) => fetchPlaces({ bbox, zoom: 5, from })));
      return parts.flat();
    },
    staleTime: 60_000,
    retry: false,
  });

export const placesQuery = (p: PlacesParams) =>
  queryOptions({
    queryKey: ['me', 'geo', 'places', p.bbox, p.zoom, p.from ?? 'all'],
    queryFn: () => fetchPlaces(p),
    staleTime: 60_000,
    retry: false,
  });

export const placeTracksQuery = (geohash: string, from?: string) =>
  queryOptions({
    queryKey: ['me', 'geo', 'place', geohash, from ?? 'all'],
    queryFn: async () => {
      const qs = new URLSearchParams({ geohash, limit: '50' });
      if (from) qs.set('from', from);
      return (await apiRequest<GeoPlaceTrackDto[]>(`${BASE}/place?${qs}`)).data;
    },
    staleTime: 60_000,
  });

export async function postNearby(lat: number, lng: number): Promise<NearbyDto | null> {
  const qs = new URLSearchParams({ lat: String(lat), lng: String(lng) });
  return (await apiRequest<NearbyDto | null>(`${BASE}/nearby?${qs}`)).data;
}

export async function downloadExport(): Promise<void> {
  const res = await apiFetch(`${BASE}/export`);
  if (!res.ok) throw new Error(`export ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'volna-geo-memory.json';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
