import { useCallback } from 'react';
import { useAuthStore } from '../auth/authStore';
import { showLoginPrompt } from '../player/loginPrompt';

/**
 * Для действий, доступных только вошедшим (лайк, «в плейлист»). Возвращает функцию-проверку:
 * вошедшему — `true`; гостю показывается диалог со входом (возврат через state.from), пока идёт стартовая проверка сессии — `false` без перехода.
 */
export function useRequireLogin(): () => boolean {
  return useCallback(() => {
    const { status } = useAuthStore.getState();
    if (status === 'authed') return true;
    if (status === 'guest') showLoginPrompt();
    return false;
  }, []);
}
