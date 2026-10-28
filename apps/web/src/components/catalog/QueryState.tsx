import { RotateCw } from 'lucide-react';
import { errorMessage } from '../../api/errors';

/** Ошибка загрузки с кнопкой «Повторить». */
export function QueryError({
  error,
  onRetry,
  title = 'Не удалось загрузить',
}: {
  error: unknown;
  onRetry: () => void;
  title?: string;
}) {
  return (
    <div className="query-error" role="alert">
      <p className="query-error__title">{title}</p>
      <p className="muted">{errorMessage(error)}</p>
      <button type="button" className="btn btn--secondary" onClick={onRetry}>
        <RotateCw size={16} aria-hidden="true" /> Повторить
      </button>
    </div>
  );
}

/** Заглушка на время загрузки: серые блоки с мерцанием, скринридеру — одно «Загрузка…». */
export function Skeleton({
  kind,
  count = 6,
  label = 'Загрузка…',
}: {
  kind: 'cards' | 'rows' | 'tiles' | 'hero';
  count?: number;
  label?: string;
}) {
  return (
    <div className={`skeleton skeleton--${kind}`} aria-busy="true">
      <span className="visually-hidden" role="status">
        {label}
      </span>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="skeleton__item" aria-hidden="true" />
      ))}
    </div>
  );
}
