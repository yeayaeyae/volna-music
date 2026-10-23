import { loginSchema } from '@volna/shared';
import { useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { describeAuthError } from '../auth/describeError';
import {
  PasswordField,
  TextField,
  useCountdown,
  zodFieldErrors,
  type FieldErrors,
} from '../auth/forms';
import { fromLocationState } from '../auth/returnTo';
import { login } from '../auth/session';
import { YandexButton } from '../auth/YandexButton';

const FIELDS = ['email', 'password'] as const;

export function LoginPage() {
  const location = useLocation();
  const from = fromLocationState(location.state);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const { left, start } = useCountdown();
  const passwordRef = useRef<HTMLInputElement>(null);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending || left > 0) return;
    setFormError(null);
    setRateLimited(false);

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setPending(true);
    try {
      await login(parsed.data);
    } catch (err) {
      const d = describeAuthError(err, FIELDS);
      setErrors(d.fields);
      setFormError(d.form);
      if (d.retryAfter !== null) {
        setRateLimited(true);
        start(d.retryAfter);
      }
      if (d.invalidCredentials) {
        // email остаётся, пароль очищаем (US-02.5)
        setPassword('');
        passwordRef.current?.focus();
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="auth-page">
      <h1>Вход</h1>
      <p className="muted">Войдите, чтобы сохранять музыку и оформление в профиле.</p>

      <form className="auth-form" onSubmit={(e) => void onSubmit(e)} noValidate>
        <TextField
          label="Email"
          type="email"
          name="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={setEmail}
          error={errors.email}
        />
        <PasswordField
          label="Пароль"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
          error={errors.password}
          inputRef={passwordRef}
        />

        {formError && (!rateLimited || left > 0) && (
          <p className="hint hint--error" role="alert">
            {formError}
          </p>
        )}

        <button
          type="submit"
          className="btn btn--primary btn--block"
          disabled={pending || left > 0}
        >
          {left > 0 ? `Повторите через ${left} с` : pending ? 'Входим…' : 'Войти'}
        </button>
      </form>

      <div className="auth-divider" aria-hidden="true">
        <span>или</span>
      </div>
      <YandexButton returnTo={from} />

      <p className="auth-switch">
        Нет аккаунта?{' '}
        <Link to="/register" state={location.state}>
          Зарегистрироваться
        </Link>
      </p>
    </section>
  );
}
