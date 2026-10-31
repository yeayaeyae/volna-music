import { useQuery } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { Link } from 'react-router';
import { fetchHealth } from '../api/health';

/**
 * Плашка о неполадках сервиса со ссылкой на /status. Пока всё работает (или идёт проверка),
 * не показывается вовсе: «Сервис работает» не несёт информации.
 */
export function ServiceStatus() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: fetchHealth,
    staleTime: 60_000,
    retry: false,
  });
  const down = health.isError;
  const degraded = !down && health.data !== undefined && health.data.status !== 'ok';
  if (!down && !degraded) return null;
  return (
    <div className="service-alert" role="status">
      <Link to="/status" className="service-alert__link">
        <TriangleAlert size={16} aria-hidden="true" />
        {down ? 'Сервис недоступен' : 'Часть сервисов недоступна'}
      </Link>
    </div>
  );
}
