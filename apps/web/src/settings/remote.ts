import {
  uiSettingsSchema,
  type SettingsMeta,
  type SettingsResponse,
  type UiSettings,
} from '@volna/shared';
import { apiRequest } from '../api/client';
import { sanitizeUiSettings } from './sanitize';

export interface RemoteSettings {
  settings: UiSettings;
  /** true — на сервере настройки ещё не сохранялись (пришли значения по умолчанию). */
  isDefault: boolean;
}

function readSettings(value: unknown): UiSettings {
  const parsed = uiSettingsSchema.safeParse(value);
  return parsed.success ? parsed.data : sanitizeUiSettings(value);
}

/** GET /api/me/settings. Картинка фона не участвует: на сервере только type, blur, dim. */
export async function loadRemote(): Promise<RemoteSettings> {
  const { data, meta } = await apiRequest<SettingsResponse, SettingsMeta>('/me/settings');
  return { settings: readSettings(data?.settings), isDefault: meta?.isDefault !== false };
}

/** PUT /api/me/settings — тело целиком (полная замена). Возвращает сохранённое. */
export async function saveRemote(settings: UiSettings): Promise<UiSettings> {
  const { data } = await apiRequest<SettingsResponse, SettingsMeta>('/me/settings', {
    method: 'PUT',
    json: settings,
  });
  return readSettings(data?.settings);
}
