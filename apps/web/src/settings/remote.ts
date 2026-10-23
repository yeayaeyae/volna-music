import type { UiSettings } from './schema';

// Синхронизация с профилем — заглушки. Сейчас не вызываются: настройки живут только локально.
// Когда появятся вход и эндпоинты, подключить в settingsStore (см. US-34):
//  - после входа: serverSettings = await loadRemote(); если есть — применить, иначе saveRemote(local);
//  - при изменениях: saveRemote с debounce ~1 с (в теле только { type: 'image', blur, dim } — без картинки).

/** TODO: GET /api/me/settings → data.settings (или null, если на сервере пусто). */
export async function loadRemote(): Promise<UiSettings | null> {
  throw new Error('loadRemote: GET /api/me/settings ещё не подключён');
}

/** TODO: PUT /api/me/settings, тело — объект UiSettings целиком. */
export async function saveRemote(_settings: UiSettings): Promise<void> {
  throw new Error('saveRemote: PUT /api/me/settings ещё не подключён');
}
