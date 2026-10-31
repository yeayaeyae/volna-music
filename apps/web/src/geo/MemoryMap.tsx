import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { TILE_ATTRIBUTION, TILE_URL } from './config';
import { placeLabel } from './logic';
import type { GeoPlaceDto } from './types';

export interface MapView {
  bbox: string;
  zoom: number;
}

interface Props {
  places: GeoPlaceDto[];
  selected: string | null;
  onSelect: (geohash: string) => void;
  onViewChange: (view: MapView) => void;
  /** Точки, на которые нужно один раз подогнать карту (центр по данным). */
  fit: { lat: number; lng: number }[] | null;
  /** Переместить карту (кнопка «Где я»). */
  target: { lat: number; lng: number; n: number } | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** bbox для API: ширина не больше 180°, широта в пределах Web Mercator. */
export function boundsToBbox(b: L.LatLngBounds): string {
  const c = b.getCenter();
  let west = clamp(b.getWest(), -179.9, 179.9);
  let east = clamp(b.getEast(), -179.9, 179.9);
  if (east - west > 179) {
    west = clamp(c.lng - 89.5, -179.9, 179.9);
    east = clamp(c.lng + 89.5, -179.9, 179.9);
  }
  const south = clamp(b.getSouth(), -85, 85);
  const north = clamp(b.getNorth(), -85, 85);
  return [west, south, east, north].map((n) => n.toFixed(4)).join(',');
}

export default function MemoryMap({
  places,
  selected,
  onSelect,
  onViewChange,
  fit,
  target,
}: Props) {
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const cb = useRef({ onSelect, onViewChange });
  useEffect(() => {
    cb.current = { onSelect, onViewChange };
  });
  const fitted = useRef(false);

  useEffect(() => {
    if (!elRef.current) return;
    const map = L.map(elRef.current, {
      center: [55.75, 37.62],
      zoom: 4,
      minZoom: 3,
      worldCopyJump: false,
    });
    L.tileLayer(TILE_URL, { attribution: TILE_ATTRIBUTION, maxZoom: 19 }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const emit = () =>
      cb.current.onViewChange({
        bbox: boundsToBbox(map.getBounds()),
        zoom: Math.round(map.getZoom()),
      });
    map.on('moveend', emit);
    emit();
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const p of places) {
      const label = `${placeLabel(p)}: прослушиваний ${p.listenCount}`;
      const size = 28 + Math.min(20, Math.round(Math.log2(p.listenCount + 1) * 3));
      const icon = L.divIcon({
        className: `geo-pin${p.geohash === selected ? ' geo-pin--active' : ''}`,
        html: `<span>${p.listenCount}</span>`,
        iconSize: [size, size],
      });
      const marker = L.marker([p.lat, p.lng], { icon, keyboard: true, title: label });
      marker.on('click', () => cb.current.onSelect(p.geohash));
      marker.addTo(layer);
      const el = marker.getElement();
      el?.setAttribute('role', 'button');
      el?.setAttribute('aria-label', label);
    }
  }, [places, selected]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !fit || fit.length === 0 || fitted.current) return;
    fitted.current = true;
    map.fitBounds(L.latLngBounds(fit.map((p) => [p.lat, p.lng] as [number, number])), {
      maxZoom: 13,
      padding: [30, 30],
    });
  }, [fit]);

  useEffect(() => {
    if (target) mapRef.current?.setView([target.lat, target.lng], 14);
  }, [target]);

  return (
    <div
      ref={elRef}
      className="geo-map"
      role="application"
      aria-label="Карта мест, где вы слушали музыку. Список мест ниже."
    />
  );
}
