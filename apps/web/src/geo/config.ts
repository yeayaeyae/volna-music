/** Подложка карты. Адрес и атрибуция в конфиге (решение владельца); можно переопределить через .env. */
export const TILE_URL: string =
  (import.meta.env.VITE_MAP_TILE_URL as string | undefined) ??
  'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export const TILE_ATTRIBUTION: string =
  (import.meta.env.VITE_MAP_ATTRIBUTION as string | undefined) ??
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

/** Не чаще одной подсказки «Ты здесь уже был» за это число часов. */
export const HINT_INTERVAL_HOURS = 6;
export const HINT_STORAGE_KEY = 'volna:geo-hint-at';

/** Параметры разового чтения положения при записи прослушивания. */
export const LISTEN_POSITION = { maximumAge: 5 * 60_000, timeout: 3_000 } as const;
