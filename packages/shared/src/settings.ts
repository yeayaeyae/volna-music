import { z } from 'zod';

// Настройки оформления (контракт: docs/API.md, раздел Settings). Лишние поля запрещены.

export const uiBackgroundSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('solid') }),
  z.strictObject({
    type: z.literal('gradient'),
    gradientId: z.string().min(1).max(40),
  }),
  z.strictObject({
    type: z.literal('image'),
    blur: z.number().min(0).max(30),
    dim: z.number().min(0).max(80),
  }),
]);

export const uiSettingsSchema = z.strictObject({
  version: z.literal(1),
  theme: z.enum(['dark', 'light', 'system']),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Цвет в формате #rrggbb'),
  background: uiBackgroundSchema,
  fontSize: z.enum(['s', 'm', 'l']),
  density: z.enum(['normal', 'compact']),
});

export type UiSettings = z.infer<typeof uiSettingsSchema>;
export type UiBackground = z.infer<typeof uiBackgroundSchema>;

export const defaultUiSettings: UiSettings = {
  version: 1,
  theme: 'dark',
  // контраст белого текста на #6d4aff ≥ 4.5:1 (у #7c5cff — 4.35:1, ниже AA)
  accent: '#6d4aff',
  background: { type: 'solid' },
  fontSize: 'm',
  density: 'normal',
};

export interface SettingsResponse {
  settings: UiSettings;
}

export interface SettingsMeta {
  /** true, если на сервере ничего не сохранено и возвращены значения по умолчанию */
  isDefault: boolean;
}
