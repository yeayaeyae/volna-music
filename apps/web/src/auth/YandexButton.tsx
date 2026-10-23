import { AUTH_ERROR_CODES } from '@volna/shared';
import { useEffect, useState } from 'react';
import { errorMessage, isApiError } from '../api/errors';
import { navigateExternal } from '../lib/navigate';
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
  const [unavailable, setUnavailable] = useState(false);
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
      if (isApiError(e, AUTH_ERROR_CODES.YANDEX_NOT_CONFIGURED)) setUnavailable(true);
      else setError(isApiError(e) ? errorMessage(e) : 'Не удалось начать вход через Яндекс');
    }
  };

  return (
    <div className="yandex">
      <button
        type="button"
        className="btn btn--yandex"
        disabled={pending || unavailable}
        onClick={() => void onClick()}
      >
        <span className="ya-logo" aria-hidden="true">
          Я
        </span>
        {unavailable
          ? 'Вход через Яндекс пока недоступен'
          : pending
            ? 'Переходим в Яндекс…'
            : 'Войти с Яндекс ID'}
      </button>
      {error && (
        <p className="form-field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
