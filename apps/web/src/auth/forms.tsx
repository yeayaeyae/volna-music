import type { ValidationErrorDetail } from '@volna/shared';
import { Eye, EyeOff } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
} from 'react';
import type { ZodError } from 'zod';

/** Сообщения об ошибках по именам полей. */
export type FieldErrors = Partial<Record<string, string>>;

/** Первая ошибка каждого поля из результата zod-валидации. */
export function zodFieldErrors(error: ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const field = typeof issue.path[0] === 'string' ? issue.path[0] : 'body';
    out[field] ??= issue.message;
  }
  return out;
}

/**
 * error.details сервера → ошибки полей формы. Поля, которых нет в форме (например, `body`),
 * попадают в `rest` и показываются общим сообщением.
 */
export function detailsToFieldErrors(
  details: ValidationErrorDetail[],
  fields: readonly string[],
): { fields: FieldErrors; rest: string[] } {
  const out: FieldErrors = {};
  const rest: string[] = [];
  for (const d of details) {
    const name = d.field.split('.')[0] ?? d.field;
    if (fields.includes(name)) out[name] ??= d.message;
    else rest.push(d.message);
  }
  return { fields: out, rest };
}

/** Обратный отсчёт в секундах (для Retry-After). */
export function useCountdown() {
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearTimeout(id);
  }, [left]);

  const start = useCallback((seconds: number) => setLeft(Math.max(0, Math.ceil(seconds))), []);
  return { left, start };
}

interface FieldShellProps {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  children: (aria: {
    'aria-invalid': boolean;
    'aria-describedby': string | undefined;
  }) => ReactNode;
}

function FieldShell({ id, label, hint, error, children }: FieldShellProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  return (
    <div className="form-field">
      <label htmlFor={id} className="form-field__label">
        {label}
      </label>
      {children({ 'aria-invalid': !!error, 'aria-describedby': describedBy || undefined })}
      {hint && (
        <div id={hintId} className="form-field__hint">
          {hint}
        </div>
      )}
      {error && (
        <p id={errorId} className="form-field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

interface TextFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'value' | 'onChange'
> {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  error?: string | undefined;
  inputRef?: Ref<HTMLInputElement>;
}

export function TextField({
  label,
  value,
  onChange,
  hint,
  error,
  inputRef,
  className,
  ...rest
}: TextFieldProps) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      {(aria) => (
        <input
          {...rest}
          {...aria}
          id={id}
          ref={inputRef}
          className={`input ${className ?? ''}`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </FieldShell>
  );
}

export function PasswordField({
  label,
  value,
  onChange,
  hint,
  error,
  inputRef,
  ...rest
}: Omit<TextFieldProps, 'type'>) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      {(aria) => (
        <div className="password-wrap">
          <input
            {...rest}
            {...aria}
            id={id}
            ref={inputRef}
            className="input input--password"
            type={visible ? 'text' : 'password'}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
          <button
            type="button"
            className="icon-btn password-wrap__toggle"
            aria-label={visible ? 'Скрыть пароль' : 'Показать пароль'}
            aria-pressed={visible}
            onClick={() => setVisible((v) => !v)}
          >
            {visible ? (
              <EyeOff size={18} aria-hidden="true" />
            ) : (
              <Eye size={18} aria-hidden="true" />
            )}
          </button>
        </div>
      )}
    </FieldShell>
  );
}
