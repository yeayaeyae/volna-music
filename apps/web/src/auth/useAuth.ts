import { useAuthStore } from './authStore';

/** Текущее состояние входа для компонентов. */
export function useAuth() {
  const status = useAuthStore((s) => s.status);
  const user = useAuthStore((s) => s.user);
  return { status, user, isAuthed: status === 'authed', isLoading: status === 'loading' };
}
