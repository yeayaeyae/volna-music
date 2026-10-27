import { Link } from 'react-router';
import { errorMessage } from '../../api/errors';
import { ApiRequestError } from '../../api/requestError';
import { QueryError } from './QueryState';

/** 404 или 400 (плохой адрес): страница показывает «не найдено». */
export function isMissingEntity(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 404 || error.status === 400);
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404;
}

/** Ошибка страницы сущности: 404 и 400 (плохой адрес) — «не найдено» со ссылкой на главную, остальное — «Повторить». */
export function EntityError({
  error,
  onRetry,
  notFoundTitle,
}: {
  error: unknown;
  onRetry: () => void;
  notFoundTitle: string;
}) {
  if (isNotFound(error)) {
    return (
      <div className="empty" role="alert">
        <h1>{notFoundTitle}</h1>
        <p>Возможно, ссылка устарела или материал был удалён.</p>
        <Link className="btn btn--primary" to="/">
          На главную
        </Link>
      </div>
    );
  }
  if (error instanceof ApiRequestError && error.status === 400) {
    return (
      <div className="empty" role="alert">
        <h1>{notFoundTitle}</h1>
        <p>{error.details[0]?.message ?? errorMessage(error)}</p>
        <Link className="btn btn--primary" to="/">
          На главную
        </Link>
      </div>
    );
  }
  return <QueryError error={error} onRetry={onRetry} />;
}
