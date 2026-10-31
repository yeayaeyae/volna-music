import { create } from 'zustand';
import type { GeoPrecision, GeoSettingsDto, HomeZoneDto } from './types';

/** Синхронное зеркало настройки: единственный источник решения «можно ли трогать геолокацию». */
interface GeoState {
  enabled: boolean;
  precision: GeoPrecision;
  homeZones: HomeZoneDto[];
  apply: (s: GeoSettingsDto) => void;
  reset: () => void;
}

export const useGeoStore = create<GeoState>((set) => ({
  enabled: false,
  precision: 'precise',
  homeZones: [],
  apply: (s) => set({ enabled: s.enabled, precision: s.precision, homeZones: s.homeZones }),
  reset: () => set({ enabled: false, precision: 'precise', homeZones: [] }),
}));
