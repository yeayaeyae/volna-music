import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../api/client';
import {
  toGalaxyData,
  type GalaxyDto,
  type GalaxyLayout,
  type GalaxyMeta,
  type GalaxyData,
} from './types';
import { computeLayout } from './layout';

export const galaxyQuery = () =>
  queryOptions({
    queryKey: ['me', 'galaxy'],
    queryFn: async () => {
      const { data, meta } = await apiRequest<GalaxyDto, GalaxyMeta>('/me/galaxy');
      return { data: toGalaxyData(data), meta };
    },
    staleTime: 60_000,
  });

export { getTracksByIds as fetchTracksByIds } from '../catalog/api';

/** Раскладка в Web Worker; без Worker (тесты, старые окружения) считается синхронно. */
export function runLayout(data: GalaxyData): {
  promise: Promise<GalaxyLayout>;
  cancel: () => void;
} {
  if (typeof Worker === 'undefined') {
    return { promise: Promise.resolve(computeLayout(data.stars, data.edges)), cancel: () => {} };
  }
  const worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
  const promise = new Promise<GalaxyLayout>((resolve) => {
    worker.onmessage = (e: MessageEvent<{ layout: GalaxyLayout }>) => {
      resolve(e.data.layout);
      worker.terminate();
    };
    worker.onerror = () => {
      worker.terminate();
      resolve(computeLayout(data.stars, data.edges));
    };
    worker.postMessage({ id: 1, stars: data.stars, edges: data.edges });
  });
  return { promise, cancel: () => worker.terminate() };
}
