import { useQuery } from '@tanstack/react-query';
import type { HealthStatus } from '@volna/shared';
import { apiGet } from '../api/client';

function StatusDot({ up }: { up: boolean }) {
  return <span className={up ? 'dot dot--up' : 'dot dot--down'} aria-hidden="true" />;
}

export function HomePage() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => apiGet<HealthStatus>('/health'),
  });
  const data = health.data?.data;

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
            <li>
              <StatusDot up /> API
            </li>
            <li>
              <StatusDot up={data.db === 'up'} /> База данных
            </li>
            <li>
              <StatusDot up={data.storage === 'up'} /> Хранилище аудио
            </li>
          </ul>
        )}
      </div>
    </section>
  );
}
