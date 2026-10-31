import { LISTEN_POSITION } from './config';
import { useGeoStore } from './geoStore';
import { inHomeZone } from './logic';
import type { ListenGeo } from './types';

/**
 * Положение для `POST /tracks/:id/listen`. Пока настройка выключена, возвращает undefined, не загружая
 * модуль геолокации. Включена: разовый getCurrentPosition (кэш 5 мин, таймаут 3 с); разрешение само
 * не запрашиваем: если оно не выдано, молча пропускаем. Любые ошибки тихие.
 */
export async function getListenGeo(): Promise<ListenGeo | undefined> {
  // общий потолок 3 с (и на проверку разрешения, и на чтение): не успели — listen уходит без geo
  return Promise.race([
    readGeo(),
    new Promise<undefined>((r) => setTimeout(r, LISTEN_POSITION.timeout)),
  ]);
}

async function readGeo(): Promise<ListenGeo | undefined> {
  const { enabled, homeZones } = useGeoStore.getState();
  if (!enabled) return undefined;
  try {
    const pos = await import('./position');
    const perm = await pos.queryPermission();
    if (perm === 'denied' || perm === 'prompt') return undefined;
    const fix = await pos.getPosition(LISTEN_POSITION);
    if (inHomeZone(fix, homeZones)) return undefined;
    return { lat: fix.lat, lng: fix.lng, accuracy: Math.round(fix.accuracy) };
  } catch {
    return undefined;
  }
}
