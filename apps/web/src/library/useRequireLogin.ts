import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useAuthStore } from '../auth/authStore';

/**
 * Для действий, доступных только вошедшим (лайк, «в плейлист»). Возвращает функцию-проверку:
 * вошедшему — `true`; гость отправляется на /login с возвратом на текущую страницу
 * (state.from, как в RequireAuth), пока идёт стартовая проверка сессии — `false` без перехода.
 */
export function useRequireLogin(): () => boolean {
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.pathname + location.search;
  return useCallback(() => {
    const { status } = useAuthStore.getState();
    if (status === 'authed') return true;
    if (status === 'guest') navigate('/login', { state: { from } });
    return false;
  }, [navigate, from]);
}
