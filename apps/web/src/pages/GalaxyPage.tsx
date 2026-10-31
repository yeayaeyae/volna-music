import { lazy, Suspense } from 'react';
import { RequireAuth } from '../auth/RequireAuth';
import { usePageTitle } from '../lib/usePageTitle';
import { Link } from 'react-router';

export const LazyGalaxyPanel = lazy(() =>
  import('../galaxy/GalaxyPanel').then((m) => ({ default: m.GalaxyPanel })),
);

export function GalaxyGuest() {
  return (
    <section className="empty" aria-labelledby="galaxy-guest">
      <h2 id="galaxy-guest">Войдите, чтобы увидеть свою галактику</h2>
      <p>Ваши лайки и прослушивания превратятся в звёздное небо.</p>
      <Link className="btn btn--primary" to="/login" state={{ from: '/galaxy' }}>
        Войти
      </Link>
    </section>
  );
}

export function GalaxyPage() {
  usePageTitle('Галактика');
  return (
    <section className="entity">
      <h1>Галактика</h1>
      <RequireAuth fallback={<GalaxyGuest />}>
        <Suspense fallback={<p role="status">Загружаем…</p>}>
          <LazyGalaxyPanel />
        </Suspense>
      </RequireAuth>
    </section>
  );
}
