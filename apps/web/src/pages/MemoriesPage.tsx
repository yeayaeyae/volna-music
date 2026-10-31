import { lazy, Suspense } from 'react';
import { Link } from 'react-router';
import { RequireAuth } from '../auth/RequireAuth';
import { usePageTitle } from '../lib/usePageTitle';

export const LazyMemoriesPanel = lazy(() =>
  import('../geo/MemoriesPanel').then((m) => ({ default: m.MemoriesPanel })),
);

export function MemoriesPage() {
  usePageTitle('Гео-память');
  return (
    <section className="entity">
      <h1>Гео-память</h1>
      <RequireAuth title="Гео-память">
        <p className="muted">
          Места, где вы слушали музыку. Видны только вам; управление и стирание данных в{' '}
          <Link to="/settings">настройках</Link>.
        </p>
        <Suspense fallback={<p role="status">Загружаем…</p>}>
          <LazyMemoriesPanel />
        </Suspense>
      </RequireAuth>
    </section>
  );
}
