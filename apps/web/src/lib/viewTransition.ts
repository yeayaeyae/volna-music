import { useLayoutEffect } from 'react';
import { flushSync } from 'react-dom';
import { useLocation, type NavigateOptions, type To } from 'react-router';

/**
 * View Transitions API с безопасным откатом. Если браузер её не умеет или включено «уменьшить движение»,
 * изменение применяется сразу, без анимации; страница при этом получает лёгкий CSS-fade (`.page`).
 */
type Starter = (cb: () => void | Promise<void>) => { finished: Promise<unknown> };

function starter(): Starter | null {
  if (typeof document === 'undefined') return null;
  const fn = (document as unknown as { startViewTransition?: Starter }).startViewTransition;
  if (typeof fn !== 'function') return null;
  if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return null;
  }
  return fn.bind(document);
}

export type TransitionKind = 'page' | 'player';

export function canTransition(): boolean {
  return starter() !== null;
}

export function runTransition(update: () => void | Promise<void>, kind: TransitionKind): void {
  const start = starter();
  if (!start) {
    void update();
    return;
  }
  const root = document.documentElement;
  // атрибут ставится до снимка: по нему CSS решает, какие элементы выделять в отдельные слои
  root.dataset.vt = kind;
  try {
    const t = start(update);
    void t.finished.finally(() => {
      if (root.dataset.vt === kind) delete root.dataset.vt;
    });
  } catch {
    delete root.dataset.vt;
    void update();
  }
}

/** Применение React-состояния внутри перехода: новые элементы должны оказаться в DOM к моменту снимка. */
export function runStateTransition(update: () => void, kind: TransitionKind): void {
  runTransition(() => flushSync(update), kind);
}

// ── навигация ────────────────────────────────────────────────────────────────
let pendingNav: (() => void) | null = null;

/** Переход по маршруту внутри View Transition: промис завершается, когда Layout увидел новый адрес. */
export function navigateWithTransition(
  navigate: (to: To, opts?: NavigateOptions) => void | Promise<void>,
  to: To,
  opts?: NavigateOptions,
): void {
  runTransition(
    () =>
      new Promise<void>((resolve) => {
        const done = () => {
          pendingNav = null;
          resolve();
        };
        pendingNav = done;
        void navigate(to, opts);
        // страховка: адрес не сменился (тот же маршрут), снимок не должен ждать вечно
        setTimeout(done, 600);
      }),
    'page',
  );
}

/** Вызывается из Layout: после смены адреса отпускает ожидающий снимок перехода. */
export function useNavigationSettled(): void {
  const location = useLocation();
  useLayoutEffect(() => {
    pendingNav?.();
  }, [location]);
}
