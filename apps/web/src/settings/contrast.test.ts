import { describe, expect, it } from 'vitest';
import {
  accentTextColor,
  contrastRatio,
  hexToRgb,
  mixHex,
  readableTextColor,
  relativeLuminance,
} from './contrast';

describe('hexToRgb', () => {
  it('разбирает #rrggbb и #rgb', () => {
    expect(hexToRgb('#6d4aff')).toEqual({ r: 109, g: 74, b: 255 });
    expect(hexToRgb('#fff')).toEqual({ r: 255, g: 255, b: 255 });
  });
  it('возвращает null для не-цвета', () => {
    expect(hexToRgb('red')).toBeNull();
    expect(hexToRgb('#12345')).toBeNull();
  });
});

describe('contrastRatio', () => {
  it('чёрный на белом = 21, одинаковые цвета = 1', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#336699', '#336699')).toBeCloseTo(1, 5);
  });
  it('симметричен', () => {
    expect(contrastRatio('#6d4aff', '#ffffff')).toBeCloseTo(
      contrastRatio('#ffffff', '#6d4aff'),
      10,
    );
  });
  it('яркость белого = 1, чёрного = 0', () => {
    expect(relativeLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 5);
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBe(0);
  });
});

describe('readableTextColor', () => {
  it('на светлых акцентах — чёрный, на тёмных — белый', () => {
    expect(readableTextColor('#ffffff')).toBe('#000000');
    expect(readableTextColor('#ffff00')).toBe('#000000');
    expect(readableTextColor('#000000')).toBe('#ffffff');
    expect(readableTextColor('#6d4aff')).toBe('#ffffff');
  });

  it('контраст не ниже 4.5:1 на любом цвете из сетки', () => {
    const steps = [0, 51, 102, 153, 204, 255];
    for (const r of steps)
      for (const g of steps)
        for (const b of steps) {
          const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
          expect(contrastRatio(hex, readableTextColor(hex))).toBeGreaterThanOrEqual(4.5);
        }
  });
});

describe('accentTextColor (--accent-text)', () => {
  const surfaces = {
    dark: ['#0f0f14', '#181820', '#22222c'],
    light: ['#f5f5f8', '#ffffff', '#ececf3'],
  } as const;

  it('акцент по умолчанию на тёмной поверхности осветляется до ≥ 4.5:1 (в т.ч. на подсветке строки)', () => {
    const text = accentTextColor('#6d4aff', 'dark');
    expect(text).not.toBe('#6d4aff');
    for (const s of surfaces.dark) {
      expect(contrastRatio(text, s)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(text, mixHex('#6d4aff', s, 0.18))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('достаточно контрастный акцент не меняется', () => {
    expect(accentTextColor('#ffff00', 'dark')).toBe('#ffff00');
    expect(accentTextColor('#000000', 'light')).toBe('#000000');
  });

  it('на светлой теме светлые акценты затемняются', () => {
    const text = accentTextColor('#ffff00', 'light');
    expect(text).not.toBe('#ffff00');
    for (const s of surfaces.light) {
      expect(contrastRatio(text, s)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('любой цвет из сетки в обеих темах даёт контраст ≥ 4.5:1 на всех поверхностях', () => {
    const steps = [0, 85, 170, 255];
    for (const theme of ['dark', 'light'] as const)
      for (const r of steps)
        for (const g of steps)
          for (const b of steps) {
            const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
            const text = accentTextColor(hex, theme);
            for (const s of surfaces[theme]) {
              expect(contrastRatio(text, s), `${hex} ${theme} на ${s}`).toBeGreaterThanOrEqual(4.5);
              expect(contrastRatio(text, mixHex(hex, s, 0.18))).toBeGreaterThanOrEqual(4.5);
            }
          }
  });

  it('не-цвет возвращается как есть', () => {
    expect(accentTextColor('red', 'dark')).toBe('red');
  });
});
