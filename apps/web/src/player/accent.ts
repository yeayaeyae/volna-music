import { useMemo } from 'react';
import { useCoverColor } from '../lib/dominantColor';

// Акцент плеера из обложки и контрастный цвет текста поверх него (HANDOFF.md, раздел 5).
// Это отдельный акцент плеера: пользовательский акцент из «Оформления» остаётся для остального интерфейса.

export const FALLBACK_ACCENT = '#D7FF3A';
export const INK_DARK = '#111111';
export const INK_LIGHT = '#F5F5F0';
export const MIN_CONTRAST = 4.5;

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface PlayerAccent {
  accent: string;
  ink: string;
}

/** `#rgb`, `#rrggbb` и `rgb(r g b)` / `rgb(r, g, b)`; иначе null. */
export function parseColor(input: string): Rgb | null {
  const s = input.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
  if (hex) {
    let h = hex[1]!;
    if (h.length === 3) h = Array.from(h, (c) => c + c).join('');
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }
  const m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(s);
  if (m) return { r: Math.min(255, +m[1]!), g: Math.min(255, +m[2]!), b: Math.min(255, +m[3]!) };
  return null;
}

export function toHex({ r, g, b }: Rgb): string {
  const h = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

/** Относительная яркость по WCAG 2.x. */
export function luminance({ r, g, b }: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

interface Hsl {
  h: number;
  s: number;
  l: number;
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === R) h = (G - B) / d + (G < B ? 6 : 0);
  else if (max === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  return { h: h * 60, s, l };
}

function hslToRgb({ h, s, l }: Hsl): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  // целые каналы: контраст считается по тому цвету, который реально попадёт в CSS
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

const DARK = parseColor(INK_DARK)!;
const LIGHT = parseColor(INK_LIGHT)!;

/** Лучший по контрасту цвет текста для фона и его контраст. */
export function bestInk(bg: Rgb): { ink: string; ratio: number } {
  const dark = contrastRatio(bg, DARK);
  const light = contrastRatio(bg, LIGHT);
  return dark >= light ? { ink: INK_DARK, ratio: dark } : { ink: INK_LIGHT, ratio: light };
}

/**
 * Делает цвет обложки акцентом плеера: яркий и насыщенный (серые остаются серыми), а `ink` - `#111`
 * или `#F5F5F0` с контрастом не ниже 4.5:1. Для «средних» цветов, где не проходит ни один из двух,
 * акцент сдвигается по светлоте до нужного контраста.
 */
export function resolveAccent(color: string | null | undefined): PlayerAccent {
  const rgb = color ? parseColor(color) : null;
  if (!rgb) return { accent: FALLBACK_ACCENT, ink: INK_DARK };
  const hsl = rgbToHsl(rgb);
  if (hsl.s > 0.12) hsl.s = Math.max(hsl.s, 0.6);
  hsl.l = Math.min(0.72, Math.max(0.48, hsl.l));
  let current = hslToRgb(hsl);
  let best = bestInk(current);
  // нужен контраст: светлый акцент темнеет к тёмному ink и наоборот; шаг мелкий, цикл конечный
  const towardLight = luminance(current) > 0.18;
  for (let i = 0; i < 60 && best.ratio < MIN_CONTRAST; i++) {
    hsl.l = Math.min(1, Math.max(0, hsl.l + (towardLight ? 0.015 : -0.015)));
    current = hslToRgb(hsl);
    best = bestInk(current);
  }
  return { accent: toHex(current), ink: best.ink };
}

/** Акцент и ink текущего трека; пока цвет считается или обложки нет - фолбэк `#D7FF3A`. */
export function usePlayerAccent(coverUrl: string | undefined): PlayerAccent {
  const color = useCoverColor(coverUrl);
  return useMemo(() => resolveAccent(color), [color]);
}
