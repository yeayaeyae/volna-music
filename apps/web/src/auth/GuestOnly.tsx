import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { fromLocationState } from './returnTo';
import { useAuth } from './useAuth';

/** Для /login и /register: вошедшего уводим на страницу, откуда пришли (или на /). */
export function GuestOnly({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') {
    return (
      <p className="muted" role="status">
        Проверяем вход…
      </p>
    );
  }
  if (status === 'authed') return <Navigate to={fromLocationState(location.state)} replace />;
  return <>{children}</>;
}
