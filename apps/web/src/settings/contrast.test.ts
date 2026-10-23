import { describe, expect, it } from 'vitest';
import { contrastRatio, hexToRgb, readableTextColor, relativeLuminance } from './contrast';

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
