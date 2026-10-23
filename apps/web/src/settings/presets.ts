export interface AccentPreset {
  id: string;
  label: string;
  color: string;
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'violet', label: 'Фиолетовый', color: '#6d4aff' },
  { id: 'blue', label: 'Синий', color: '#3b82f6' },
  { id: 'cyan', label: 'Бирюзовый', color: '#06b6d4' },
  { id: 'green', label: 'Зелёный', color: '#10b981' },
  { id: 'yellow', label: 'Жёлтый', color: '#eab308' },
  { id: 'orange', label: 'Оранжевый', color: '#f97316' },
  { id: 'red', label: 'Красный', color: '#ef4444' },
  { id: 'pink', label: 'Розовый', color: '#ec4899' },
];

export interface GradientPreset {
  id: string;
  label: string;
  /** Вариант для тёмной темы. */
  dark: string;
  /** Вариант для светлой темы — светлый, чтобы текст оставался читаемым. */
  light: string;
}

export const GRADIENT_PRESETS: readonly GradientPreset[] = [
  {
    id: 'aurora',
    label: 'Аврора',
    dark: 'linear-gradient(135deg, #1b1038 0%, #0f2a3d 100%)',
    light: 'linear-gradient(135deg, #e6dcff 0%, #d3ecff 100%)',
  },
  {
    id: 'sunset',
    label: 'Закат',
    dark: 'linear-gradient(135deg, #3a1330 0%, #3b2110 100%)',
    light: 'linear-gradient(135deg, #ffe3d3 0%, #ffd0e4 100%)',
  },
  {
    id: 'ocean',
    label: 'Океан',
    dark: 'linear-gradient(135deg, #06243a 0%, #0b4a5e 100%)',
    light: 'linear-gradient(135deg, #d7f1ff 0%, #c9f5ec 100%)',
  },
  {
    id: 'forest',
    label: 'Лес',
    dark: 'linear-gradient(135deg, #0e2a1e 0%, #1d3a1f 100%)',
    light: 'linear-gradient(135deg, #dff5e3 0%, #f1f8d6 100%)',
  },
  {
    id: 'candy',
    label: 'Леденец',
    dark: 'linear-gradient(135deg, #3a1030 0%, #1d1b4a 100%)',
    light: 'linear-gradient(135deg, #ffd9ec 0%, #e4dcff 100%)',
  },
  {
    id: 'graphite',
    label: 'Графит',
    dark: 'linear-gradient(135deg, #1a1c22 0%, #2b2f3a 100%)',
    light: 'linear-gradient(135deg, #eceef2 0%, #d8dce6 100%)',
  },
];

export function findGradient(id: string): GradientPreset | undefined {
  return GRADIENT_PRESETS.find((g) => g.id === id);
}
