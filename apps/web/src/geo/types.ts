import type { TrackDto } from '@volna/shared';

import type { GeoHomeZoneDto, GeoPlaceDto, GeoPrecision, GeoSettingsDto } from '@volna/shared';

export type { GeoPlaceDto, GeoPrecision, GeoSettingsDto };
export type HomeZoneDto = GeoHomeZoneDto;

export interface GeoPlaceTrackDto {
  track: TrackDto;
  listenCount: number;
  lastListenedAt: string;
}

export interface NearbyDto {
  place: { geohash: string; lat: number; lng: number };
  memory: { month: string; listenCount: number; tracks: TrackDto[] };
}

export interface ListenGeo {
  lat: number;
  lng: number;
  accuracy?: number;
}

export type MemoryPeriod = 'week' | 'month' | 'year' | 'all';
