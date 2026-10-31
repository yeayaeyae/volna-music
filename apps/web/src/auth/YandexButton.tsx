import { AUTH_ERROR_CODES } from '@volna/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { errorMessage, isApiError } from '../api/errors';
import { navigateExternal } from '../lib/navigate';
import { fetchPublicConfig } from '../config/publicConfig';
import { saveReturnTo } from './returnTo';
import { fetchYandexUrl } from './session';

/** Адрес авторизации должен быть https (http допускаем только для localhost в разработке). */
function isSafeAuthUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost');
  } catch {
    return false;
  }
}

interface Props {
  /** Страница, на которую вернуться после входа (запоминается в sessionStorage). */
  returnTo: string;
}

export function YandexButton({ returnTo }: Props) {
  const [pending, setPending] = useState(false);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  // возврат кнопкой «Назад» из bfcache не должен оставлять кнопку заблокированной
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setPending(false);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  const onClick = async () => {
    setError(null);
    setPending(true);
    try {
      const url = await fetchYandexUrl();
      if (!isSafeAuthUrl(url)) throw new Error('bad url');
      saveReturnTo(returnTo);
      navigateExternal(url);
      // страница уходит на Яндекс — кнопку оставляем заблокированной
    } catch (e) {
      setPending(false);
      if (isApiError(e, AUTH_ERROR_CODES.YANDEX_NOT_CONFIGURED)) {
        // сервер без ключей Яндекса: кнопку убираем совсем (и на соседней странице тоже)
        queryClient.setQueryData(YANDEX_AVAILABLE_KEY, false);
      } else setError(isApiError(e) ? errorMessage(e) : 'Не удалось начать вход через Яндекс');
    }
  };

  return (
    <div className="yandex">
      <button
        type="button"
        className="btn btn--yandex"
        disabled={pending}
        onClick={() => void onClick()}
      >
        <span className="ya-logo" aria-hidden="true">
          Я
        </span>
        {pending ? 'Переходим в Яндекс…' : 'Войти с Яндекс ID'}
      </button>
      {error && (
        <p className="form-field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export const YANDEX_AVAILABLE_KEY = ['auth', 'yandex-available'] as const;

/**
 * Настроен ли на сервере вход через Яндекс. Источник - публичный конфиг (GET /api/config): если
 * `yandexEnabled === false`, адрес `/auth/yandex/url` не запрашивается вовсе. Если конфиг получить
 * нельзя (старый сервер, сеть), проверяем по-старому: GET /auth/yandex/url отвечает 503
 * YANDEX_NOT_CONFIGURED, если нет ключей; любая другая ошибка не считается отказом. Результат кэшируется.
 */
export function useYandexAvailable() {
  return useQuery({
    queryKey: YANDEX_AVAILABLE_KEY,
    queryFn: async () => {
      try {
        return (await fetchPublicConfig()).yandexEnabled;
      } catch {
        /* конфиг недоступен: проверяем по адресу входа */
      }
      try {
        await fetchYandexUrl();
        return true;
      } catch (e) {
        return !isApiError(e, AUTH_ERROR_CODES.YANDEX_NOT_CONFIGURED);
      }
    },
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
}

/** «или» + кнопка Яндекса. Пока проверка идёт и если Яндекс не настроен, не показывается вовсе. */
export function YandexSection({ returnTo }: Props) {
  const { data } = useYandexAvailable();
  if (data !== true) return null;
  return (
    <>
      <div className="auth-divider" aria-hidden="true">
        <span>или</span>
      </div>
      <YandexButton returnTo={returnTo} />
    </>
  );
}
