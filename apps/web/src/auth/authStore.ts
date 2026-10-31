import type { AuthResponse, PublicUser } from '@volna/shared';
import { create } from 'zustand';
import { markSession } from './sessionHint';

/**
 * Сессия в памяти. Access-токен нигде не сохраняется (ни localStorage, ни sessionStorage):
 * после перезагрузки его восстанавливает тихий POST /api/auth/refresh по httpOnly-cookie.
 *  - loading — стартовый refresh ещё идёт;
 *  - guest   — не вошли;
 *  - authed  — вошли.
 */
export type AuthStatus = 'loading' | 'guest' | 'authed';

export interface AuthState {
  status: AuthStatus;
  accessToken: string | null;
  user: PublicUser | null;
  setSession: (auth: AuthResponse) => void;
  clear: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  status: 'loading',
  accessToken: null,
  user: null,
  setSession: ({ accessToken, user }) => {
    markSession();
    set({ status: 'authed', accessToken, user });
  },
  clear: () => set({ status: 'guest', accessToken: null, user: null }),
}));

/**
 * Ждёт окончания стартового silent refresh (статус перестаёт быть `loading`).
 * Запросы, зависящие от пользователя, не должны уходить раньше: токена в памяти ещё нет,
 * и сервер ответит как гостю (например, 404 на свой приватный плейлист).
 */
export function waitForSessionRestore(): Promise<void> {
  if (useAuthStore.getState().status !== 'loading') return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = useAuthStore.subscribe((state) => {
      if (state.status === 'loading') return;
      unsubscribe();
      resolve();
    });
  });
}

export function isAuthResponse(value: unknown): value is AuthResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as { accessToken?: unknown; user?: unknown };
  return (
    typeof v.accessToken === 'string' &&
    v.accessToken.length > 0 &&
    typeof v.user === 'object' &&
    v.user !== null &&
    typeof (v.user as { id?: unknown }).id === 'number'
  );
}
