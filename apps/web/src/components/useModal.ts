import { useEffect, type RefObject } from 'react';

/**
 * Поведение модального окна: фокус на нужный элемент, Escape закрывает,
 * остальное приложение (#root) становится inert, фокус возвращается на кнопку, открывшую окно.
 */
export function useModal(onClose: () => void, initialFocus: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    initialFocus.current?.focus();
    const root = document.getElementById('root');
    if (root) root.inert = true;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (root) root.inert = false;
      opener?.focus?.();
    };
  }, [onClose, initialFocus]);
}
