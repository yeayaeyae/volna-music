import { playCatalogTracks } from '../catalog/playback';
import { pushToast } from '../toast/toastStore';
import { postNearby } from './api';
import { HINT_INTERVAL_HOURS, HINT_STORAGE_KEY, LISTEN_POSITION } from './config';
import { useGeoStore } from './geoStore';
import { hintText, inHomeZone, shouldCheckHint } from './logic';

function readLast(): number | null {
  try {
    const raw = localStorage.getItem(HINT_STORAGE_KEY);
    return raw === null ? null : Number(raw);
  } catch {
    return null;
  }
}

/**
 * Подсказка «Ты здесь уже был…». Только при включённой настройке и УЖЕ выданном разрешении (само разрешение
 * не запрашивает, G-3); не чаще раза в HINT_INTERVAL_HOURS (момент проверки хранится в localStorage).
 * Ошибки тихие. Возвращает true, если тост показан.
 */
export async function runNearbyHint(now = Date.now()): Promise<boolean> {
  const { enabled, homeZones } = useGeoStore.getState();
  if (!enabled) return false;
  if (!shouldCheckHint(readLast(), now, HINT_INTERVAL_HOURS)) return false;
  try {
    localStorage.setItem(HINT_STORAGE_KEY, String(now));
  } catch {
    /* хранилище недоступно: подсказка покажется не чаще раза за сессию, ниже */
  }
  try {
    const pos = await import('./position');
    if ((await pos.queryPermission()) !== 'granted') return false;
    const fix = await pos.getPosition(LISTEN_POSITION);
    if (inHomeZone(fix, homeZones)) return false;
    const nearby = await postNearby(fix.lat, fix.lng);
    if (!nearby || nearby.memory.tracks.length === 0) return false;
    const tracks = nearby.memory.tracks;
    pushToast(hintText(nearby.memory), 'info', 15_000, {
      label: 'Включить',
      onClick: () => playCatalogTracks(tracks, 0, 'collection'),
    });
    return true;
  } catch {
    return false;
  }
}
