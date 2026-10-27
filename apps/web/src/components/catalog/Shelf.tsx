import type { ReactNode } from 'react';
import { useId } from 'react';

/**
 * Полка: заголовок и горизонтальный ряд карточек. На мобильных ряд прокручивается пальцем
 * (scroll-snap), на десктопе — колесом/трекпадом или клавиатурой (контейнер фокусируем).
 */
export function Shelf({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="shelf" aria-labelledby={id}>
      <h2 id={id} className="shelf__title">
        {title}
      </h2>
      <div className="shelf__row" role="list" tabIndex={0} aria-labelledby={id}>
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
