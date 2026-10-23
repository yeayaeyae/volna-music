import { useQuery } from '@tanstack/react-query';
import { fetchHealth } from '../api/health';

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

export function HomePage() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
  });
  const data = health.data;

  return (
    <section>
      <h1>Главная</h1>
      <p className="muted">Здесь будут «Моя волна», новинки и подборки.</p>

      <div className="card">
        <h2>Состояние сервиса</h2>
        {health.isPending && <p className="muted">Проверяем…</p>}
        {health.isError && (
          <p>
            <StatusDot up={false} /> API недоступен — запустите backend (
            <code>npm run dev:api</code>)
          </p>
        )}
        {data && (
          <ul className="status-list">
            {/* ответ получен — значит, сам API работает, даже если БД или хранилище недоступны (503) */}
            <StatusItem up label="API" />
            <StatusItem up={data.db === 'up'} label="База данных" />
            <StatusItem up={data.storage === 'up'} label="Хранилище аудио" />
          </ul>
        )}
      </div>
    </section>
  );
}
