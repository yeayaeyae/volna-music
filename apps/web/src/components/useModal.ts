import { useEffect, type RefObject } from 'react';

/** Открытые окна, верхнее — последнее: Escape закрывает только его, #root остаётся inert, пока открыто хоть одно. */
const stack: symbol[] = [];

/**
 * Поведение модального окна: фокус на нужный элемент, Escape закрывает,
 * остальное приложение (#root) становится inert, фокус возвращается на кнопку, открывшую окно.
 * Окна можно вкладывать (диалог «в плейлист» поверх полноэкранного плеера).
 */
export function useModal(onClose: () => void, initialFocus: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const me = Symbol('modal');
    stack.push(me);
    initialFocus.current?.focus();
    const root = document.getElementById('root');
    if (root) root.inert = true;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stack[stack.length - 1] === me) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = stack.indexOf(me);
      if (i >= 0) stack.splice(i, 1);
      if (root && stack.length === 0) root.inert = false;
      opener?.focus?.();
    };
  }, [onClose, initialFocus]);
}
