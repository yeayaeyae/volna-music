import type { TrackDto } from '@volna/shared';
import { describe, expect, it } from 'vitest';
import type { Page } from '../catalog/api';
import { makeTrackDto } from '../test/helpers';
import { createCatalogWaveSource, shuffled } from './catalogWave';

/** Каталог из `total` треков: popular отдаёт id 1…total, new — тот же набор в обратном порядке. */
function fakeCatalog(total: number) {
  const all: TrackDto[] = Array.from({ length: total }, (_, i) => makeTrackDto(i + 1));
  const calls: string[] = [];
  const fetchPage = async (sort: string, page: number, limit: number): Promise<Page<TrackDto>> => {
    calls.push(`${sort}:${page}`);
    const list = sort === 'new' ? [...all].reverse() : all;
    return {
      items: list.slice((page - 1) * limit, page * limit),
      meta: { page, limit, total },
    };
  };
  return { fetchPage, calls };
}

describe('catalogWave', () => {
  it('отдаёт треки без повторов и порциями', async () => {
    const { fetchPage } = fakeCatalog(120);
    const source = createCatalogWaveSource(fetchPage, () => 0.5);
    const first = await source.load(50);
    const second = await source.load(25);
    const ids = [...first, ...second].map((t) => t.id);
    expect(first.length).toBeGreaterThanOrEqual(50);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('когда каталог кончился, начинает новый круг, а не зависает', async () => {
    const { fetchPage } = fakeCatalog(10);
    const source = createCatalogWaveSource(fetchPage);
    const first = await source.load(50);
    expect(first).toHaveLength(10);
    const again = await source.load(10);
    expect(again.length).toBeGreaterThan(0);
  });

  it('пустой каталог даёт пустой список', async () => {
    const { fetchPage } = fakeCatalog(0);
    expect(await createCatalogWaveSource(fetchPage).load(50)).toEqual([]);
  });

  it('shuffled не теряет элементы', () => {
    expect(shuffled([1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});
