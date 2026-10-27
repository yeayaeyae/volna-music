import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { fetchHealth } from '../api/health';

/** Маленький индикатор состояния сервиса в подвале: точка + ссылка на подробную страницу /status. */
export function ServiceStatus() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    staleTime: 60_000,
    retry: false,
  });
  const state = health.isError
    ? 'down'
    : health.data?.status === 'ok'
      ? 'up'
      : health.data
        ? 'warn'
        : 'wait';
  const text =
    state === 'up'
      ? 'Сервис работает'
      : state === 'warn'
        ? 'Часть сервисов недоступна'
        : state === 'down'
          ? 'Сервис недоступен'
          : 'Проверяем сервис…';
  return (
    <div className="site-footer">
      <Link to="/status" className="site-footer__status">
        <span className={`dot dot--${state}`} aria-hidden="true" />
        {text}
      </Link>
    </div>
  );
}
