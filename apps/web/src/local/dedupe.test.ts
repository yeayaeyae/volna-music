import { describe, expect, it } from 'vitest';
import { computeFingerprint, isDuplicate } from './dedupe';

const file = (content: string | Uint8Array, name = 'a.mp3') =>
  new File([content as BlobPart], name, { type: 'audio/mpeg' });

describe('computeFingerprint', () => {
  it('одинаковое содержимое под разными именами → один отпечаток', async () => {
    expect(await computeFingerprint(file('abc', 'one.mp3'))).toBe(
      await computeFingerprint(file('abc', 'two.mp3')),
    );
  });

  it('одинаковое имя, но разное содержимое → разные отпечатки', async () => {
    expect(await computeFingerprint(file('abc'))).not.toBe(await computeFingerprint(file('abd')));
  });

  it('SHA-256 известной строки', async () => {
    expect(await computeFingerprint(file('abc'))).toBe(
      'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('большие файлы: размер + хэш первого и последнего куска', async () => {
    const big = new Uint8Array(3 * 1024 * 1024).fill(7);
    const a = await computeFingerprint(file(big), 1024);
    expect(a.startsWith(`large:${big.length}:`)).toBe(true);

    // правка в середине (вне первого и последнего мегабайта) отпечаток не меняет
    const changedMiddle = big.slice();
    changedMiddle[1536 * 1024] = 9;
    expect(await computeFingerprint(file(changedMiddle), 1024)).toBe(a);

    // правка в последнем мегабайте — меняет
    const changedTail = big.slice();
    changedTail[big.length - 10] = 9;
    expect(await computeFingerprint(file(changedTail), 1024)).not.toBe(a);
  });
});

describe('isDuplicate', () => {
  it('ищет отпечаток среди известных', () => {
    const known = new Set(['sha256:aaa']);
    expect(isDuplicate('sha256:aaa', known)).toBe(true);
    expect(isDuplicate('sha256:bbb', known)).toBe(false);
  });
});
