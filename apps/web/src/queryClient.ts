import { QueryClient } from '@tanstack/react-query';

/** Общий клиент запросов: его же очищает auth при выходе (чужие данные не остаются в кэше). */
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
