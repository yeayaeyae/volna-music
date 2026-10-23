import { registerSchema } from '@volna/shared';
import { useState, type FormEvent } from 'react';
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
import { register } from '../auth/session';
import { YandexButton } from '../auth/YandexButton';

const FIELDS = ['email', 'displayName', 'username', 'password'] as const;

/** Показывать счётчик байт, когда до предела (72 байта UTF-8, ограничение bcrypt) осталось немного. */
const BYTES_LIMIT = 72;
const BYTES_WARN_FROM = 56;

export function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

function PasswordHint({ password }: { password: string }) {
  const bytes = utf8Bytes(password);
  const chars = [...password].length;
  const near = bytes >= BYTES_WARN_FROM;
  return (
    <>
      8–72 символа, минимум одна буква и одна цифра.
      {near && (
        <span
          className={bytes > BYTES_LIMIT ? 'counter counter--over' : 'counter'}
          role="status"
          data-testid="password-bytes"
        >
          {' '}
          Байт: {bytes} из {BYTES_LIMIT}
          {bytes !== chars ? ' (кириллица занимает 2 байта)' : ''}
        </span>
      )}
    </>
  );
}

export function RegisterPage() {
  const location = useLocation();
  const from = fromLocationState(location.state);

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const { left, start } = useCountdown();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pending || left > 0) return;
    setFormError(null);
    setRateLimited(false);

    // пустой username не отправляем: сервер сгенерирует его из email
    const parsed = registerSchema.safeParse({
      email,
      password,
      displayName,
      ...(username.trim() === '' ? {} : { username }),
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setPending(true);
    try {
      await register(parsed.data);
    } catch (err) {
      // финальное слово за сервером: его details показываем у полей
      const d = describeAuthError(err, FIELDS);
      setErrors(d.fields);
      setFormError(d.form);
      if (d.retryAfter !== null) {
        setRateLimited(true);
        start(d.retryAfter);
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="auth-page">
      <h1>Регистрация</h1>
      <p className="muted">Создайте аккаунт, чтобы сохранять музыку и оформление в профиле.</p>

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
        <TextField
          label="Имя"
          name="displayName"
          autoComplete="name"
          value={displayName}
          onChange={setDisplayName}
          hint="Как вас будут видеть другие, до 50 символов."
          error={errors.displayName}
        />
        <TextField
          label="Имя пользователя (необязательно)"
          name="username"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={setUsername}
          hint="Если не указать, мы создадим его из email. 3–30 символов: латиница, цифры и «_»."
          error={errors.username}
        />
        <PasswordField
          label="Пароль"
          name="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          hint={<PasswordHint password={password} />}
          error={errors.password}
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
          {left > 0
            ? `Повторите через ${left} с`
            : pending
              ? 'Создаём аккаунт…'
              : 'Зарегистрироваться'}
        </button>
      </form>

      <div className="auth-divider" aria-hidden="true">
        <span>или</span>
      </div>
      <YandexButton returnTo={from} />

      <p className="auth-switch">
        Уже есть аккаунт?{' '}
        <Link to="/login" state={location.state}>
          Войти
        </Link>
      </p>
    </section>
  );
}
