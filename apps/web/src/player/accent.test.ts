import { describe, expect, it } from 'vitest';
import {
  FALLBACK_ACCENT,
  INK_DARK,
  INK_LIGHT,
  MIN_CONTRAST,
  contrastRatio,
  parseColor,
  resolveAccent,
} from './accent';

describe('parseColor', () => {
  it('понимает hex и rgb()', () => {
    expect(parseColor('#D7FF3A')).toEqual({ r: 215, g: 255, b: 58 });
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseColor('rgb(10 20 30)')).toEqual({ r: 10, g: 20, b: 30 });
    expect(parseColor('rgb(10, 20, 30)')).toEqual({ r: 10, g: 20, b: 30 });
    expect(parseColor('красный')).toBeNull();
  });
});

describe('resolveAccent', () => {
  it('без цвета - фолбэк #D7FF3A с тёмным ink', () => {
    expect(resolveAccent(null)).toEqual({ accent: FALLBACK_ACCENT, ink: INK_DARK });
    expect(resolveAccent('не цвет')).toEqual({ accent: FALLBACK_ACCENT, ink: INK_DARK });
  });

  it('ink - #111 или #F5F5F0 и контраст с акцентом не ниже 4.5:1 для любого цвета обложки', () => {
    const steps = [0, 32, 64, 96, 128, 160, 192, 224, 255];
    let checked = 0;
    for (const r of steps) {
      for (const g of steps) {
        for (const b of steps) {
          const { accent, ink } = resolveAccent(`rgb(${r} ${g} ${b})`);
          expect([INK_DARK, INK_LIGHT], `rgb(${r} ${g} ${b})`).toContain(ink);
          const ratio = contrastRatio(parseColor(accent)!, parseColor(ink)!);
          expect(ratio, `rgb(${r} ${g} ${b}) -> ${accent}/${ink}`).toBeGreaterThanOrEqual(
            MIN_CONTRAST,
          );
          checked += 1;
        }
      }
    }
    expect(checked).toBe(729);
  });

  it('фолбэк тоже проходит контраст', () => {
    const { accent, ink } = resolveAccent(null);
    expect(contrastRatio(parseColor(accent)!, parseColor(ink)!)).toBeGreaterThanOrEqual(
      MIN_CONTRAST,
    );
  });

  it('тёмный цвет обложки осветляется, чтобы акцент оставался ярким', () => {
    const { accent } = resolveAccent('rgb(20 10 90)');
    const rgb = parseColor(accent)!;
    expect(Math.max(rgb.r, rgb.g, rgb.b)).toBeGreaterThan(120);
  });
});
