import type { AuthResponse, PublicUser } from '@volna/shared';
import { create } from 'zustand';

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
  setSession: ({ accessToken, user }) => set({ status: 'authed', accessToken, user }),
  clear: () => set({ status: 'guest', accessToken: null, user: null }),
}));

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
