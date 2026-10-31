import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '../api/client';

/** GET /api/config: публичные флаги возможностей сервера (без авторизации). */
export interface PublicConfig {
  yandexEnabled: boolean;
  spotifyImportEnabled: boolean;
}

/** Отсутствующий флаг считается выключенным; ошибка запроса пробрасывается вызывающему. */
export async function fetchPublicConfig(): Promise<PublicConfig> {
  const { data } = await apiRequest<Partial<PublicConfig>>('/config', { auth: false });
  return {
    yandexEnabled: data.yandexEnabled === true,
    spotifyImportEnabled: data.spotifyImportEnabled === true,
  };
}

export const publicConfigQuery = () =>
  queryOptions({
    queryKey: ['config'],
    queryFn: fetchPublicConfig,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
