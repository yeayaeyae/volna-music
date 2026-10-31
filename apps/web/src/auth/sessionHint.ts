/**
 * Подсказка «была ли в этом браузере сессия» (не секрет и не токен). Три значения:
 *  - ключа нет: ещё ни разу не проверяли (в том числе уже вошедшие до появления подсказки) - делаем один refresh;
 *  - '1': сессия была - делаем refresh при старте;
 *  - '0': проверили, сессии нет - гость не дёргает POST /api/auth/refresh и не получает 401 в консоли.
 */
export const SESSION_HINT_KEY = 'volna:had-session';

export type SessionHint = 'yes' | 'no' | 'unknown';

export function readSessionHint(): SessionHint {
  try {
    const v = localStorage.getItem(SESSION_HINT_KEY);
    return v === '1' ? 'yes' : v === '0' ? 'no' : 'unknown';
  } catch {
    // localStorage недоступен (приватный режим, запрет): считаем, что сессия могла быть
    return 'unknown';
  }
}

/** Нужно ли пробовать refresh при старте: всегда, кроме явного «сессии нет». */
export function shouldTryRefresh(): boolean {
  return readSessionHint() !== 'no';
}

function write(value: '0' | '1'): void {
  try {
    localStorage.setItem(SESSION_HINT_KEY, value);
  } catch {
    /* нет хранилища - подсказка не сохранится */
  }
}

/** Вход или удачный refresh. */
export function markSession(): void {
  write('1');
}

/** Refresh отклонён (401) или выход: сессии нет. */
export function forgetSession(): void {
  write('0');
}
