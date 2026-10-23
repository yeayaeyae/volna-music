const KEY = 'volna:return-to';

/** Пути, на которые нельзя возвращаться после входа (иначе петля или чужой адрес). */
const BLOCKED = ['/login', '/register', '/auth/'];

/** Безопасный внутренний путь или '/'. Внешние адреса и `//host` отбрасываются. */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/';
  if (value.includes('\\')) return '/';
  if (BLOCKED.some((p) => value === p || value.startsWith(p) || value.startsWith(`${p}?`))) {
    return '/';
  }
  return value;
}

export function saveReturnTo(path: string): void {
  try {
    sessionStorage.setItem(KEY, safeReturnPath(path));
  } catch {
    /* sessionStorage недоступен — вернёмся на главную */
  }
}

/** Достаёт сохранённый путь и сразу забывает его. */
export function takeReturnTo(): string {
  try {
    const value = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return safeReturnPath(value);
  } catch {
    return '/';
  }
}

/** Путь, откуда пришли на /login или /register (state от <Link> / RequireAuth). */
export function fromLocationState(state: unknown): string {
  if (typeof state === 'object' && state !== null && 'from' in state) {
    return safeReturnPath((state as { from?: unknown }).from);
  }
  return '/';
}
