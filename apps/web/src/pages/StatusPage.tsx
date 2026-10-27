import { useQuery } from '@tanstack/react-query';
import { fetchHealth } from '../api/health';
import { usePageTitle } from '../lib/usePageTitle';

function StatusDot({ up }: { up: boolean }) {
  return <span className={up ? 'dot dot--up' : 'dot dot--down'} aria-hidden="true" />;
}

/** Цвет точки дублируется текстом для скринридеров и тех, кто не различает цвета. */
function StatusItem({ up, label }: { up: boolean; label: string }) {
  return (
    <li>
      <StatusDot up={up} /> {label}
      <span className="visually-hidden">{up ? ': работает' : ': недоступно'}</span>
    </li>
  );
}

/** Состояние сервиса (раньше было на главной): API, база данных, хранилище аудио. */
export function StatusPage() {
  usePageTitle('Состояние сервиса');
  const health = useQuery({ queryKey: ['health'], queryFn: fetchHealth });
  const data = health.data;

  return (
    <section>
      <h1>Состояние сервиса</h1>
      <div className="card">
        {health.isPending && <p className="muted">Проверяем…</p>}
        {health.isError && (
          <>
            <p role="alert">
              <StatusDot up={false} /> API недоступен. Проверьте соединение и нажмите «Проверить
              снова».
            </p>
            <p className="muted">
              Запускаете проект на своём компьютере? Выполните <code>npm run local</code>.
            </p>
          </>
        )}
        {data && (
          <ul className="status-list">
            {/* ответ получен — значит, сам API работает, даже если БД или хранилище недоступны (503) */}
            <StatusItem up label="API" />
            <StatusItem up={data.db === 'up'} label="База данных" />
            <StatusItem up={data.storage === 'up'} label="Хранилище аудио" />
          </ul>
        )}
        <button type="button" className="btn btn--secondary" onClick={() => void health.refetch()}>
          Проверить снова
        </button>
      </div>
    </section>
  );
}
