import { LogIn } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useAuth } from './useAuth';

interface Props {
  children: ReactNode;
  /** Что показать гостю вместо страницы. По умолчанию — приглашение войти. */
  fallback?: ReactNode;
  /** Название раздела для текста приглашения. */
  title?: string;
}

export function SignInPrompt({ title }: { title?: string }) {
  const location = useLocation();
  const from = location.pathname + location.search;
  return (
    <section className="empty" aria-labelledby="signin-title">
      <LogIn size={32} aria-hidden="true" />
      <h2 id="signin-title">{title ? `${title}: нужен вход` : 'Нужен вход'}</h2>
      <p>Войдите или зарегистрируйтесь, чтобы пользоваться этим разделом.</p>
      <div className="toolbar">
        <Link className="btn btn--primary" to="/login" state={{ from }}>
          Войти
        </Link>
        <Link className="btn btn--secondary" to="/register" state={{ from }}>
          Зарегистрироваться
        </Link>
      </div>
    </section>
  );
}

/**
 * Обёртка для страниц, которым нужен вход. Пока идёт стартовый refresh — ничего не мигает;
 * гость видит приглашение войти (после возврата с /login попадёт обратно на эту страницу).
 */
export function RequireAuth({ children, fallback, title }: Props) {
  const { status } = useAuth();
  if (status === 'loading') {
    return (
      <p className="muted" role="status">
        Проверяем вход…
      </p>
    );
  }
  if (status === 'guest') return <>{fallback ?? <SignInPrompt title={title} />}</>;
  return <>{children}</>;
}
