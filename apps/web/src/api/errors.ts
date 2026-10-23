import { AUTH_ERROR_CODES } from '@volna/shared';
import { ApiRequestError } from './requestError';

/** Человеческие тексты по error.code (таблица кодов — docs/API.md). */
const MESSAGES: Record<string, string> = {
  [AUTH_ERROR_CODES.VALIDATION_ERROR]: 'Проверьте введённые данные',
  [AUTH_ERROR_CODES.INVALID_STATE]:
    'Ссылка для входа устарела или уже использована. Попробуйте войти ещё раз',
  [AUTH_ERROR_CODES.YANDEX_AUTH_FAILED]: 'Яндекс отклонил вход. Попробуйте ещё раз',
  [AUTH_ERROR_CODES.INVALID_CREDENTIALS]: 'Неверный email или пароль',
  [AUTH_ERROR_CODES.UNAUTHORIZED]: 'Сессия истекла. Войдите снова',
  [AUTH_ERROR_CODES.REFRESH_INVALID]: 'Сессия истекла. Войдите снова',
  [AUTH_ERROR_CODES.REFRESH_REUSED]: 'Сессия завершена из соображений безопасности. Войдите снова',
  [AUTH_ERROR_CODES.ACCOUNT_BLOCKED]:
    'Аккаунт заблокирован администратором. Если вы считаете, что это ошибка, обратитесь в поддержку',
  [AUTH_ERROR_CODES.FORBIDDEN]: 'Недостаточно прав для этого действия',
  [AUTH_ERROR_CODES.EMAIL_TAKEN]: 'Этот email уже зарегистрирован. Попробуйте войти',
  [AUTH_ERROR_CODES.USERNAME_TAKEN]: 'Это имя пользователя уже занято',
  [AUTH_ERROR_CODES.ACCOUNT_CONFLICT]: 'Этот email уже привязан к другому аккаунту Яндекса',
  [AUTH_ERROR_CODES.YANDEX_UNAVAILABLE]:
    'Яндекс сейчас недоступен. Попробуйте позже или войдите по email',
  [AUTH_ERROR_CODES.YANDEX_NOT_CONFIGURED]: 'Вход через Яндекс пока недоступен',
  INTERNAL: 'Ошибка на сервере. Попробуйте позже',
  NETWORK: 'Нет соединения с сервером. Проверьте интернет и попробуйте ещё раз',
};

const GENERIC = 'Что-то пошло не так. Попробуйте ещё раз';

export function messageForCode(code: string): string | undefined {
  return MESSAGES[code];
}

export function formatRetryAfter(seconds: number): string {
  return `${seconds} с`;
}

/** Текст ошибки для пользователя. Неизвестный code → message сервера (он на русском) или общий текст. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiRequestError) {
    if (error.code === AUTH_ERROR_CODES.RATE_LIMITED) {
      return error.retryAfter
        ? `Слишком много попыток. Повторите через ${formatRetryAfter(error.retryAfter)}`
        : 'Слишком много попыток. Повторите через минуту';
    }
    return MESSAGES[error.code] ?? (error.message || GENERIC);
  }
  return GENERIC;
}

export function isApiError(error: unknown, code?: string): error is ApiRequestError {
  return error instanceof ApiRequestError && (code === undefined || error.code === code);
}
