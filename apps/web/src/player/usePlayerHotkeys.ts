import { useEffect } from 'react';
import { usePlayerStore } from './playerStore';

/** Элементы, которые сами обрабатывают пробел/стрелки — не перехватываем. */
function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  // пробел на кнопке/ссылке — это её активация, иначе сработало бы дважды
  return tag === 'BUTTON' || tag === 'A' || target.getAttribute('role') === 'button';
}

/** Пробел — play/pause, Shift+→/← — следующий/предыдущий трек. */
export function usePlayerHotkeys() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isInteractiveTarget(e.target)) return;
      const player = usePlayerStore.getState();

      if (e.code === 'Space' && !e.shiftKey) {
        if (player.index < 0) return;
        e.preventDefault();
        player.toggle();
      } else if (e.shiftKey && e.key === 'ArrowRight') {
        e.preventDefault();
        player.next();
      } else if (e.shiftKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        player.prev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
