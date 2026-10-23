import { defaultUiSettings, uiSettingsSchema, type UiSettings } from '@volna/shared';
import { User } from '../models/index.js';

export interface StoredSettings {
  settings: UiSettings;
  isDefault: boolean;
}

/** Настройки пользователя; пустое или не проходящее текущую схему значение заменяется дефолтом. */
export async function getSettings(userId: number): Promise<StoredSettings> {
  const user = await User.findByPk(userId, { attributes: ['id', 'uiSettings'] });
  const parsed = uiSettingsSchema.safeParse(user?.uiSettings);
  if (!parsed.success) return { settings: { ...defaultUiSettings }, isDefault: true };
  return { settings: parsed.data, isDefault: false };
}

/** Полная замена настроек (вход уже провалидирован uiSettingsSchema). */
export async function saveSettings(userId: number, settings: UiSettings): Promise<UiSettings> {
  await User.update({ uiSettings: settings }, { where: { id: userId } });
  return settings;
}
