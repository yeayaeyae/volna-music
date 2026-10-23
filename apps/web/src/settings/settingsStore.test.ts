import { beforeEach, describe, expect, it } from 'vitest';
import { computeCssVars } from './apply';
import { validateBackgroundFile } from './backgroundImage';
import { defaultUiSettings as DEFAULT_UI_SETTINGS } from '@volna/shared';
import { useSettingsStore } from './settingsStore';

beforeEach(() => {
  useSettingsStore.setState({
    settings: { ...DEFAULT_UI_SETTINGS, background: { type: 'solid' } },
    imageUrl: null,
  });
});

describe('settingsStore', () => {
  it('отклоняет некорректный hex и оставляет последнее валидное значение', () => {
    const { setAccent } = useSettingsStore.getState();
    expect(setAccent('#ff0000')).toBe(true);
    expect(setAccent('red')).toBe(false);
    expect(setAccent('#12')).toBe(false);
    expect(useSettingsStore.getState().settings.accent).toBe('#ff0000');
  });

  it('помнит blur/dim при переключении типа фона', () => {
    useSettingsStore.getState().setBackgroundType('image');
    useSettingsStore.getState().setImageParams({ blur: 20, dim: 60 });
    useSettingsStore.getState().setBackgroundType('solid');
    useSettingsStore.getState().setBackgroundType('image');
    expect(useSettingsStore.getState().settings.background).toEqual({
      type: 'image',
      blur: 20,
      dim: 60,
    });
  });
});

describe('computeCssVars', () => {
  it('цвет на акценте выбирается по контрасту', () => {
    const light = computeCssVars({ ...DEFAULT_UI_SETTINGS, accent: '#ffff00' }, false);
    const dark = computeCssVars({ ...DEFAULT_UI_SETTINGS, accent: '#000000' }, false);
    expect(light['--on-accent']).toBe('#000000');
    expect(dark['--on-accent']).toBe('#ffffff');
  });

  it('тип image без картинки на устройстве → сплошной фон', () => {
    const vars = computeCssVars(
      { ...DEFAULT_UI_SETTINGS, background: { type: 'image', blur: 10, dim: 50 } },
      false,
    );
    expect(vars['--bg-dim']).toBe('0');
    expect(vars['--bg-blur']).toBe('0px');
    expect(vars['--surface-opacity']).toBe('100%');
  });

  it('размер шрифта и плотность → переменные', () => {
    const vars = computeCssVars(
      { ...DEFAULT_UI_SETTINGS, fontSize: 'l', density: 'compact' },
      false,
    );
    expect(vars['--font-scale']).toBe('1.125');
    expect(vars['--density']).toBe('0.75');
  });
});

describe('validateBackgroundFile', () => {
  it('принимает jpeg/png/webp до 10 МБ', () => {
    expect(validateBackgroundFile({ type: 'image/png', size: 1000 })).toBeNull();
    expect(validateBackgroundFile({ type: 'image/webp', size: 10 * 1024 * 1024 })).toBeNull();
  });
  it('отклоняет другие типы и большие файлы', () => {
    expect(validateBackgroundFile({ type: 'image/gif', size: 1000 })).toMatch(/JPEG, PNG/);
    expect(validateBackgroundFile({ type: 'application/pdf', size: 1000 })).not.toBeNull();
    expect(validateBackgroundFile({ type: 'image/jpeg', size: 10 * 1024 * 1024 + 1 })).toMatch(
      /10 МБ/,
    );
  });
});

describe('--accent-text в CSS-переменных', () => {
  it('зависит от темы: в тёмной осветляется, в светлой затемняется', () => {
    const dark = computeCssVars(DEFAULT_UI_SETTINGS, false, 'dark');
    const light = computeCssVars(DEFAULT_UI_SETTINGS, false, 'light');
    expect(dark['--accent']).toBe('#6d4aff');
    expect(dark['--accent-text']).not.toBe('#6d4aff');
    expect(light['--accent-text']).not.toBe(dark['--accent-text']);
  });
});
