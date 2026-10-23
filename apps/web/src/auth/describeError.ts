import { AUTH_ERROR_CODES } from '@volna/shared';
import { errorMessage, isApiError } from '../api/errors';
import { detailsToFieldErrors, type FieldErrors } from './forms';

export interface DescribedAuthError {
  /** Ошибки под полями (из error.details). */
  fields: FieldErrors;
  /** Общее сообщение над кнопкой. */
  form: string | null;
  /** Секунды до следующей попытки (429). */
  retryAfter: number | null;
  invalidCredentials: boolean;
}

/** Превращает ошибку API в то, что показывает форма: по error.code, а details — у полей. */
export function describeAuthError(e: unknown, formFields: readonly string[]): DescribedAuthError {
  const base: DescribedAuthError = {
    fields: {},
    form: null,
    retryAfter: null,
    invalidCredentials: false,
  };

  if (isApiError(e, AUTH_ERROR_CODES.VALIDATION_ERROR)) {
    const { fields, rest } = detailsToFieldErrors(e.details, formFields);
    const hasFields = Object.keys(fields).length > 0;
    return {
      ...base,
      fields,
      form: rest.length > 0 ? rest.join('. ') : hasFields ? null : errorMessage(e),
    };
  }
  if (isApiError(e, AUTH_ERROR_CODES.RATE_LIMITED)) {
    // заголовок Retry-After обязателен по контракту; на случай его потери — целое окно (60 с)
    return { ...base, form: errorMessage(e), retryAfter: e.retryAfter ?? 60 };
  }
  if (isApiError(e, AUTH_ERROR_CODES.EMAIL_TAKEN)) {
    return { ...base, fields: { email: errorMessage(e) } };
  }
  if (isApiError(e, AUTH_ERROR_CODES.USERNAME_TAKEN)) {
    return { ...base, fields: { username: errorMessage(e) } };
  }
  return {
    ...base,
    form: errorMessage(e),
    invalidCredentials: isApiError(e, AUTH_ERROR_CODES.INVALID_CREDENTIALS),
  };
}
