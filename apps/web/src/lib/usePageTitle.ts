import { useEffect } from 'react';

export const APP_NAME = 'Volna';

/** Заголовок вкладки: «<Страница> — Volna»; без названия — просто «Volna». */
export function formatPageTitle(page?: string | null): string {
  const name = page?.trim();
  return name ? `${name} — ${APP_NAME}` : APP_NAME;
}

/** Задаёт `document.title` текущей страницы (WCAG 2.4.2). Вызывать до любых ранних `return`. */
export function usePageTitle(page?: string | null): void {
  const title = formatPageTitle(page);
  useEffect(() => {
    document.title = title;
  }, [title]);
}
