/** Переход на внешний адрес (OAuth Яндекса). Вынесено отдельно, чтобы подменять в тестах. */
export function navigateExternal(url: string): void {
  window.location.assign(url);
}
