import {
  defaultUiSettings,
  uiBackgroundSchema,
  uiSettingsSchema,
  type UiSettings,
} from '@volna/shared';

// Терпимый разбор локально сохранённых настроек. Схема, значения по умолчанию и типы — из @volna/shared;
// здесь только восстановление «по полям» для случая, когда в localStorage лежит частично битый объект.

export const DEFAULT_IMAGE_PARAMS = { blur: 8, dim: 30 } as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clampNumber(v: unknown, min: number, max: number): unknown {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : v;
}

/** Копия значений по умолчанию (чтобы никто не мутировал общий объект). */
export function cloneDefaultSettings(): UiSettings {
  return { ...defaultUiSettings, background: { ...defaultUiSettings.background } };
}

/**
 * Валидные поля сохраняются, невалидные/неизвестные заменяются значениями по умолчанию.
 * Настройки из будущей версии схемы игнорируются целиком.
 */
export function sanitizeUiSettings(raw: unknown): UiSettings {
  if (!isRecord(raw)) return cloneDefaultSettings();

  const strict = uiSettingsSchema.safeParse(raw);
  if (strict.success) return strict.data;

  if (typeof raw.version === 'number' && raw.version > defaultUiSettings.version) {
    return cloneDefaultSettings();
  }

  const shape = uiSettingsSchema.shape;
  const result = cloneDefaultSettings();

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
    const parsed = uiBackgroundSchema.safeParse(candidate);
    if (parsed.success) result.background = parsed.data;
  }

  return result;
}

/** Разбор строки из localStorage; любая ошибка → значения по умолчанию. */
export function parseStoredSettings(json: string | null | undefined): UiSettings {
  if (!json) return cloneDefaultSettings();
  try {
    return sanitizeUiSettings(JSON.parse(json));
  } catch {
    return cloneDefaultSettings();
  }
}

export function isValidHexColor(value: unknown): value is string {
  return uiSettingsSchema.shape.accent.safeParse(value).success;
}
