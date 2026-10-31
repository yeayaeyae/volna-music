import { useEffect, useId, useRef, useState } from 'react';
import { listenItems, type ListenLinks } from '../../catalog/preview';

/** Маленький вторичный бейдж «Превью». */
export function PreviewBadge({ className = '' }: { className?: string }) {
  return <span className={`badge badge--preview ${className}`.trim()}>Превью</span>;
}

/** Кнопка «Слушать полностью» с меню внешних сервисов (новая вкладка). Без ссылок не рисуется. */
export function ListenFullMenu({
  links,
  className = '',
}: {
  links: ListenLinks | undefined;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const items = listenItems(links);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  if (items.length === 0) return null;
  return (
    <div ref={rootRef} className={`listen-full ${className}`.trim()}>
      <button
        type="button"
        className="island__full listen-full__btn"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        Слушать полностью
      </button>
      {open && (
        <ul id={menuId} className="listen-full__menu" aria-label="Слушать полностью">
          {items.map((i) => (
            <li key={i.label}>
              <a
                href={i.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
              >
                {i.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
