/**
 * ЕДИНСТВЕННЫЙ модуль, который обращается к навигационной геолокации и к Permissions API.
 * Грузится только динамически (`import('./position')`) и только когда гео-память включена или
 * пользователь нажал «Включить» после экрана согласия. Пока настройка выключена, модуль не исполняется.
 * watchPosition не используется (G-6).
 */
export type PermState = 'granted' | 'denied' | 'prompt' | 'unknown';

export interface Fix {
  lat: number;
  lng: number;
  accuracy: number;
}

export async function queryPermission(): Promise<PermState> {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state;
  } catch {
    return 'unknown';
  }
}

export function isSupported(): boolean {
  return typeof navigator !== 'undefined' && 'geolocation' in navigator && !!navigator.geolocation;
}

/** Разовое чтение положения. Отклоняется с GeolocationPositionError / Error. */
export function getPosition(opts: { maximumAge: number; timeout: number }): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!isSupported()) {
      reject(new Error('unsupported'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      reject,
      { enableHighAccuracy: false, maximumAge: opts.maximumAge, timeout: opts.timeout },
    );
  });
}

/** Пользователь (или политика) запретил доступ: код 1 PERMISSION_DENIED. */
export function isDenied(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 1;
}
