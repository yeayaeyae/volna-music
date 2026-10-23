import { z } from 'zod';

/**
 * Настройки оформления. Контракт совпадает с будущим GET/PUT /api/me/settings
 * (позже схема переедет в packages/shared). Локальные поля, которые не должны
 * уходить на сервер (например, картинка фона), хранятся отдельно.
 */
export const UI_SETTINGS_VERSION = 1 as const;

export const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Ожидается цвет #rrggbb');

export const backgroundSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('solid') }),
  z.strictObject({ type: z.literal('gradient'), gradientId: z.string().min(1).max(32) }),
  z.strictObject({
    type: z.literal('image'),
    blur: z.number().min(0).max(30),
    dim: z.number().min(0).max(80),
  }),
]);

export const uiSettingsSchema = z.strictObject({
  version: z.literal(UI_SETTINGS_VERSION),
  theme: z.enum(['dark', 'light', 'system']),
  accent: hexColorSchema,
  background: backgroundSchema,
  fontSize: z.enum(['s', 'm', 'l']),
  density: z.enum(['normal', 'compact']),
});

export type UiSettings = z.infer<typeof uiSettingsSchema>;
export type Background = UiSettings['background'];
export type ThemeMode = UiSettings['theme'];
export type FontSize = UiSettings['fontSize'];
export type Density = UiSettings['density'];

export const DEFAULT_ACCENT = '#6d4aff';
export const DEFAULT_IMAGE_PARAMS = { blur: 8, dim: 30 } as const;

export const DEFAULT_UI_SETTINGS: UiSettings = {
  version: UI_SETTINGS_VERSION,
  theme: 'system',
  accent: DEFAULT_ACCENT,
  background: { type: 'solid' },
  fontSize: 'm',
  density: 'normal',
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clampNumber(v: unknown, min: number, max: number): unknown {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : v;
}

function cloneDefaults(): UiSettings {
  return { ...DEFAULT_UI_SETTINGS, background: { type: 'solid' } };
}

/**
 * Терпимый разбор сохранённых настроек: валидные поля сохраняются,
 * невалидные/неизвестные заменяются значениями по умолчанию.
 * Настройки из будущей версии схемы игнорируются целиком.
 */
export function sanitizeUiSettings(raw: unknown): UiSettings {
  if (!isRecord(raw)) return cloneDefaults();

  const strict = uiSettingsSchema.safeParse(raw);
  if (strict.success) return strict.data;

  if (typeof raw.version === 'number' && raw.version > UI_SETTINGS_VERSION) return cloneDefaults();

  const shape = uiSettingsSchema.shape;
  const result = cloneDefaults();

  const theme = shape.theme.safeParse(raw.theme);
  if (theme.success) result.theme = theme.data;

  const accent = shape.accent.safeParse(raw.accent);
  if (accent.success) result.accent = accent.data.toLowerCase();

  const fontSize = shape.fontSize.safeParse(raw.fontSize);
  if (fontSize.success) result.fontSize = fontSize.data;

  const density = shape.density.safeParse(raw.density);
  if (density.success) result.density = density.data;

  if (isRecord(raw.background)) {
    const bg = raw.background;
    const candidate =
      bg.type === 'image'
        ? { type: 'image', blur: clampNumber(bg.blur, 0, 30), dim: clampNumber(bg.dim, 0, 80) }
        : bg.type === 'gradient'
          ? { type: 'gradient', gradientId: bg.gradientId }
          : { type: 'solid' };
    const parsed = backgroundSchema.safeParse(candidate);
    if (parsed.success) result.background = parsed.data;
  }

  return result;
}

/** Разбор строки из localStorage; любая ошибка → значения по умолчанию. */
export function parseStoredSettings(json: string | null | undefined): UiSettings {
  if (!json) return cloneDefaults();
  try {
    return sanitizeUiSettings(JSON.parse(json));
  } catch {
    return cloneDefaults();
  }
}

export function isValidHexColor(value: unknown): value is string {
  return hexColorSchema.safeParse(value).success;
}
