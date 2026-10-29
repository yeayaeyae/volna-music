import { useEffect, useState } from 'react';

/** Включено ли «уменьшить движение». Без matchMedia (тесты) - нет. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Держит компонент смонтированным ещё `ms` после того, как `active` стал false: пока играет анимация
 * закрытия. При «уменьшить движение» размонтирует сразу. Возвращает, нужно ли рисовать компонент.
 */
export function useDelayedUnmount(active: boolean, ms: number): boolean {
  const [lingering, setLingering] = useState(false);
  const [prevActive, setPrevActive] = useState(active);
  // смена active обрабатывается прямо при рендере (без эффекта): закрытие запускает «досрочное» удержание
  if (active !== prevActive) {
    setPrevActive(active);
    setLingering(!active && !prefersReducedMotion());
  }
  useEffect(() => {
    if (!lingering) return;
    const id = window.setTimeout(() => setLingering(false), ms);
    return () => window.clearTimeout(id);
  }, [lingering, ms]);
  return active || lingering;
}
