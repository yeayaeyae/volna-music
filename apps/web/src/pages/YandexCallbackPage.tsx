import { AUTH_ERROR_CODES, yandexCallbackSchema } from '@volna/shared';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { errorMessage, messageForCode } from '../api/errors';
import { takeReturnTo } from '../auth/returnTo';
import { loginWithYandex } from '../auth/session';
import { usePageTitle } from '../lib/usePageTitle';

type View = { kind: 'working' } | { kind: 'cancelled' } | { kind: 'error'; message: string };

/**
 * state одноразовый, а StrictMode в разработке запускает эффект дважды: оба запуска
 * должны дождаться одного и того же запроса, а не слать второй (он вернул бы INVALID_STATE).
 */
const inflight = new Map<string, Promise<void>>();

function exchange(code: string, state: string): Promise<void> {
  const key = `${state}:${code}`;
  let p = inflight.get(key);
  if (!p) {
    p = loginWithYandex({ code, state });
    inflight.set(key, p);
    // не копим записи: повторный вход с тем же state всё равно невозможен
    void p.catch(() => undefined).finally(() => setTimeout(() => inflight.delete(key), 5000));
  }
  return p;
}

export function YandexCallbackPage() {
  usePageTitle('Вход через Яндекс');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [result, setResult] = useState<View | null>(null);

  const error = params.get('error');
  const code = params.get('code');
  const state = params.get('state');

  // случаи, где API не нужен: пользователь отказался на стороне Яндекса или в адресе нет code/state
  const immediate = useMemo<View | null>(() => {
    if (error) {
      return error === 'access_denied'
        ? { kind: 'cancelled' }
        : { kind: 'error', message: 'Яндекс вернул ошибку входа. Попробуйте ещё раз' };
    }
    if (!yandexCallbackSchema.safeParse({ code, state }).success) {
      return {
        kind: 'error',
        message: messageForCode(AUTH_ERROR_CODES.INVALID_STATE) ?? 'Не удалось войти',
      };
    }
    return null;
  }, [error, code, state]);

  useEffect(() => {
    if (immediate || !code || !state) return;
    let active = true;
    exchange(code, state).then(
      () => {
        if (active) navigate(takeReturnTo(), { replace: true });
      },
      (e: unknown) => {
        if (active) setResult({ kind: 'error', message: errorMessage(e) });
      },
    );
    return () => {
      active = false;
    };
  }, [immediate, code, state, navigate]);

  const view: View = immediate ?? result ?? { kind: 'working' };

  if (view.kind === 'working') {
    return (
      <section className="auth-page">
        <h1>Вход через Яндекс</h1>
        <p className="muted" role="status">
          Завершаем вход…
        </p>
      </section>
    );
  }

  return (
    <section className="auth-page">
      <h1>{view.kind === 'cancelled' ? 'Вход отменён' : 'Не удалось войти'}</h1>
      <p role="alert">
        {view.kind === 'cancelled'
          ? 'Вы отказались от входа через Яндекс. Можно войти по email или попробовать ещё раз.'
          : view.message}
      </p>
      <div className="toolbar">
        <Link className="btn btn--primary" to="/login" replace>
          Войти по email
        </Link>
        <Link className="btn btn--secondary" to="/">
          На главную
        </Link>
      </div>
    </section>
  );
}
