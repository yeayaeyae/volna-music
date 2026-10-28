import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';

/**
 * Карусель: заголовок, стрелки и горизонтальный ряд карточек. На мобильных ряд листается пальцем
 * (scroll-snap), на десктопе — стрелками, колесом/трекпадом или клавиатурой (контейнер фокусируем).
 */
export function Shelf({
  title,
  children,
  variant = 'row',
}: {
  title: string;
  children: ReactNode;
  /** row — карусель со стрелками, grid — сетка плиток (жанры). */
  variant?: 'row' | 'grid';
}) {
  const id = useId();
  const rowRef = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = rowRef.current;
    if (!el) return;
    const start = el.scrollLeft <= 1;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }));
  }, []);

  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure, children]);

  function scroll(dir: 1 | -1) {
    const el = rowRef.current;
    if (!el) return;
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: smooth ? 'smooth' : 'auto' });
  }

  return (
    <section className={`shelf${variant === 'grid' ? ' shelf--grid' : ''}`} aria-labelledby={id}>
      <div className="shelf__head">
        <h2 id={id} className="shelf__title">
          {title}
        </h2>
        {variant === 'row' && (
          <div className="shelf__arrows">
            <button
              type="button"
              className="icon-btn icon-btn--sm shelf__arrow"
              aria-label={`${title}: назад`}
              disabled={edges.start}
              onClick={() => scroll(-1)}
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--sm shelf__arrow"
              aria-label={`${title}: вперёд`}
              disabled={edges.end}
              onClick={() => scroll(1)}
            >
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <div
        ref={rowRef}
        className={variant === 'row' ? 'shelf__row' : 'shelf__grid'}
        role="list"
        tabIndex={variant === 'row' ? 0 : undefined}
        aria-labelledby={id}
        onScroll={measure}
      >
        {children}
      </div>
    </section>
  );
}

export function ShelfItem({ children }: { children: ReactNode }) {
  return (
    <div className="shelf__item" role="listitem">
      {children}
    </div>
  );
}
