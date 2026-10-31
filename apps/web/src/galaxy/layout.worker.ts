import { computeLayout } from './layout';
import type { GalaxyEdge, GalaxyStar } from './types';

interface Req {
  id: number;
  stars: GalaxyStar[];
  edges: GalaxyEdge[];
}

self.onmessage = (e: MessageEvent<Req>) => {
  const { id, stars, edges } = e.data;
  const layout = computeLayout(stars, edges);
  (self as unknown as Worker).postMessage({ id, layout }, [layout.xs.buffer, layout.ys.buffer]);
};
