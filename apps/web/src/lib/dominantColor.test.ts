import { describe, expect, it } from 'vitest';
import { pickDominant } from './dominantColor';

function pixels(...colors: [number, number, number, number?][]): Uint8ClampedArray {
  return Uint8ClampedArray.from(colors.flatMap(([r, g, b, a]) => [r, g, b, a ?? 255]));
}

describe('pickDominant', () => {
  it('берёт насыщенный цвет, а не преобладающий серый', () => {
    const grey: [number, number, number] = [128, 128, 128];
    const data = pixels(...Array(20).fill(grey), [220, 40, 40], [224, 44, 44], [218, 38, 42]);
    const c = pickDominant(data)!;
    const [r, g] = c.match(/\d+/g)!.map(Number);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(80);
  });

  it('пропускает прозрачные, почти чёрные и почти белые пиксели', () => {
    expect(pickDominant(pixels([255, 0, 0, 0], [3, 3, 3], [254, 254, 254]))).toBeNull();
  });

  it('пустые данные дают null', () => {
    expect(pickDominant(new Uint8ClampedArray(0))).toBeNull();
  });
});
