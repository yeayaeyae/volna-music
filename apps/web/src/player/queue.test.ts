import { describe, expect, it } from 'vitest';
import { getNextIndex, getPrevIndex, shuffleArray } from './queue';

describe('getNextIndex', () => {
  it('идёт вперёд внутри очереди', () => {
    expect(getNextIndex(0, 3, 'off')).toBe(1);
    expect(getNextIndex(1, 3, 'one')).toBe(2);
  });
  it('в конце: off → null, all/one → в начало', () => {
    expect(getNextIndex(2, 3, 'off')).toBeNull();
    expect(getNextIndex(2, 3, 'all')).toBe(0);
    expect(getNextIndex(2, 3, 'one')).toBe(0);
  });
  it('пустая очередь → null', () => {
    expect(getNextIndex(0, 0, 'all')).toBeNull();
  });
});

describe('getPrevIndex', () => {
  it('идёт назад', () => {
    expect(getPrevIndex(2, 3, 'off')).toBe(1);
  });
  it('на первом: all → последний, иначе тот же', () => {
    expect(getPrevIndex(0, 3, 'all')).toBe(2);
    expect(getPrevIndex(0, 3, 'off')).toBe(0);
  });
});

describe('shuffleArray', () => {
  it('сохраняет набор элементов и не мутирует исходный массив', () => {
    const src = [1, 2, 3, 4, 5];
    const out = shuffleArray(src);
    expect(out.slice().sort()).toEqual(src);
    expect(src).toEqual([1, 2, 3, 4, 5]);
  });
  it('детерминирован при заданном генераторе', () => {
    expect(shuffleArray([1, 2, 3, 4], () => 0)).toEqual([2, 3, 4, 1]);
  });
});
