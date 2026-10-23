import { describe, expect, it } from 'vitest';
import { defaultUiSettings as DEFAULT_UI_SETTINGS, uiSettingsSchema } from '@volna/shared';
import { isValidHexColor, parseStoredSettings, sanitizeUiSettings } from './sanitize';

const valid = {
  version: 1,
  theme: 'light',
  accent: '#3b82f6',
  background: { type: 'image', blur: 12, dim: 40 },
  fontSize: 'l',
  density: 'compact',
};

describe('uiSettingsSchema', () => {
  it('принимает корректные настройки всех видов фона', () => {
    expect(uiSettingsSchema.safeParse(valid).success).toBe(true);
    expect(uiSettingsSchema.safeParse({ ...valid, background: { type: 'solid' } }).success).toBe(
      true,
    );
    expect(
      uiSettingsSchema.safeParse({
        ...valid,
        background: { type: 'gradient', gradientId: 'ocean' },
      }).success,
    ).toBe(true);
  });

  it.each([
    ['тема', { theme: 'blue' }],
    ['акцент без #', { accent: '7c5cff' }],
    ['акцент названием', { accent: 'red' }],
    ['размытие > 30', { background: { type: 'image', blur: 31, dim: 0 } }],
    ['затемнение > 80', { background: { type: 'image', blur: 0, dim: 81 } }],
    ['размер шрифта', { fontSize: 'xl' }],
    ['плотность', { density: 'comfortable' }],
    ['версия', { version: 2 }],
    ['лишнее поле', { extra: 1 }],
    ['лишнее поле в фоне', { background: { type: 'solid', blur: 3 } }],
  ])('отклоняет: %s', (_name, patch) => {
    expect(uiSettingsSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
  });
});

describe('sanitizeUiSettings / parseStoredSettings', () => {
  it('валидный объект возвращается как есть', () => {
    expect(sanitizeUiSettings(valid)).toEqual(valid);
  });

  it('невалидные поля заменяются умолчаниями, валидные сохраняются', () => {
    const out = sanitizeUiSettings({ ...valid, theme: 'neon', accent: 'nope', fontSize: 's' });
    expect(out.theme).toBe(DEFAULT_UI_SETTINGS.theme);
    expect(out.accent).toBe(DEFAULT_UI_SETTINGS.accent);
    expect(out.fontSize).toBe('s');
    expect(out.density).toBe('compact');
    expect(out.background).toEqual({ type: 'image', blur: 12, dim: 40 });
  });

  it('зажимает числа фона в допустимый диапазон', () => {
    const out = sanitizeUiSettings({
      ...valid,
      theme: 'bad',
      background: { type: 'image', blur: 99, dim: -5 },
    });
    expect(out.background).toEqual({ type: 'image', blur: 30, dim: 0 });
  });

  it('мусор вместо объекта → умолчания', () => {
    expect(sanitizeUiSettings(null)).toEqual(DEFAULT_UI_SETTINGS);
    expect(sanitizeUiSettings('string')).toEqual(DEFAULT_UI_SETTINGS);
    expect(sanitizeUiSettings([1, 2])).toEqual(DEFAULT_UI_SETTINGS);
  });

  it('настройки из будущей версии игнорируются', () => {
    expect(sanitizeUiSettings({ ...valid, version: 7 })).toEqual(DEFAULT_UI_SETTINGS);
  });

  it('невалидный JSON и пустое значение → умолчания', () => {
    expect(parseStoredSettings('{oops')).toEqual(DEFAULT_UI_SETTINGS);
    expect(parseStoredSettings(null)).toEqual(DEFAULT_UI_SETTINGS);
    expect(parseStoredSettings(JSON.stringify(valid))).toEqual(valid);
  });

  it('умолчания из shared: тёмная тема, акцент #6d4aff, сплошной фон, M, обычная плотность', () => {
    expect(DEFAULT_UI_SETTINGS).toMatchObject({
      version: 1,
      theme: 'dark',
      accent: '#6d4aff',
      background: { type: 'solid' },
      fontSize: 'm',
      density: 'normal',
    });
  });
});

describe('isValidHexColor', () => {
  it('проверяет формат #rrggbb', () => {
    expect(isValidHexColor('#AbCdEf')).toBe(true);
    expect(isValidHexColor('#abc')).toBe(false);
    expect(isValidHexColor('abcdef')).toBe(false);
    expect(isValidHexColor(42)).toBe(false);
  });
});
