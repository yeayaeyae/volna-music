export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** '#rgb' / '#rrggbb' → RGB; null, если строка не цвет. */
export function hexToRgb(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1] as string;
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/** Относительная яркость по WCAG 2.x. */
export function relativeLuminance({ r, g, b }: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Контраст двух цветов по WCAG: от 1 до 21. */
export function contrastRatio(a: string, b: string): number {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  if (!ca || !cb) return 1;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const h = (v: number) =>
    Math.round(Math.min(255, Math.max(0, v)))
      .toString(16)
      .padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** Смешивание в sRGB, как color-mix(in srgb): доля `t` цвета `a` и (1 - t) цвета `b`. */
export function mixHex(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  if (!ca || !cb) return a;
  return rgbToHex({
    r: ca.r * t + cb.r * (1 - t),
    g: ca.g * t + cb.g * (1 - t),
    b: ca.b * t + cb.b * (1 - t),
  });
}

/**
 * Поверхности, на которых может стоять акцентный текст. Зеркало токенов styles.css
 * (--bg, --surface-solid, --surface-2-solid) для тёмной и светлой темы.
 */
const TEXT_SURFACES = {
  dark: ['#0f0f14', '#181820', '#22222c'],
  light: ['#f5f5f8', '#ffffff', '#ececf3'],
} as const;

/** Прозрачность подсветки (--accent-soft): строка играющего трека и hover рисуются акцентом 18% поверх поверхности. */
const ACCENT_SOFT = 0.18;
/** Запас над порогом AA 4.5:1 на округления и полупрозрачные карточки. */
export const ACCENT_TEXT_MIN_CONTRAST = 4.6;

/**
 * Акцент для ТЕКСТА (--accent-text): сам акцент, а если контраст на поверхностях темы
 * (включая подсветку акцентом) ниже порога, он осветляется (тёмная тема) или затемняется (светлая)
 * до порога. Для заливок остаётся исходный --accent.
 */
export function accentTextColor(accent: string, theme: 'dark' | 'light'): string {
  if (!hexToRgb(accent)) return accent;
  const base = TEXT_SURFACES[theme];
  const backgrounds = [...base, ...base.map((s) => mixHex(accent, s, ACCENT_SOFT))];
  const worst = (color: string) => Math.min(...backgrounds.map((bg) => contrastRatio(color, bg)));

  if (worst(accent) >= ACCENT_TEXT_MIN_CONTRAST) return accent;
  const toward = theme === 'dark' ? '#ffffff' : '#000000';
  for (let step = 1; step <= 50; step++) {
    const candidate = mixHex(toward, accent, step / 50);
    if (worst(candidate) >= ACCENT_TEXT_MIN_CONTRAST) return candidate;
  }
  return toward;
}

/** Цвет текста (белый или чёрный) с наибольшим контрастом на заданном фоне. */
export function readableTextColor(background: string): '#ffffff' | '#000000' {
  return contrastRatio(background, '#ffffff') >= contrastRatio(background, '#000000')
    ? '#ffffff'
    : '#000000';
}
