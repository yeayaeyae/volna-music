import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { ApiError, ValidationErrorDetail } from '@volna/shared';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, 'NOT_FOUND', `Маршрут ${req.method} ${req.path} не найден`));
};

export function zodDetails(error: ZodError): ValidationErrorDetail[] {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.map(String).join('.') : 'body',
    message: issue.message,
  }));
}

/**
 * Клиентские ошибки разбора тела (body-parser / raw-body / zlib) - всегда 4xx, никогда 500:
 * entity.parse.failed, entity.too.large, charset.unsupported, encoding.unsupported,
 * request.aborted, request.size.invalid, битый gzip и т.п. У них есть status 4xx и type
 * (у ошибок распаковки brotli/gzip type нет, но есть status 400 и код ERR_ или Z_).
 */
function bodyParserError(err: unknown): { status: number; type: string } | null {
  if (typeof err !== 'object' || err === null) return null;
  const { status, statusCode, type, code } = err as {
    status?: unknown;
    statusCode?: unknown;
    type?: unknown;
    code?: unknown;
  };
  const httpStatus = typeof status === 'number' ? status : statusCode;
  // status 4xx выставляют body-parser, raw-body и распаковка (у brotli/gzip type нет, но status 400)
  if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus < 500) {
    return { status: httpStatus, type: typeof type === 'string' ? type : 'unknown' };
  }
  if (typeof code === 'string' && code.startsWith('Z_')) {
    return { status: 400, type: 'encoding.invalid' };
  }
  return null;
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let status = 500;
  let body: ApiError = { error: { code: 'INTERNAL', message: 'Внутренняя ошибка сервера' } };
  const parserError = bodyParserError(err);

  if (err instanceof HttpError) {
    status = err.status;
    body = { error: { code: err.code, message: err.message, details: err.details } };
  } else if (err instanceof ZodError) {
    status = 400;
    body = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Проверьте введённые данные',
        details: zodDetails(err),
      },
    };
  } else if (err instanceof URIError) {
    // битая процент-кодировка в пути (Express: «Failed to decode param»): ошибка адреса, не тела
    status = 400;
    body = {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Не удалось разобрать адрес запроса',
        details: [
          { field: 'url', message: 'Адрес запроса содержит некорректную процент-кодировку' },
        ],
      },
    };
  } else if (parserError) {
    status = parserError.status;
    body = {
      error: {
        code: 'VALIDATION_ERROR',
        message:
          parserError.type === 'entity.too.large'
            ? 'Слишком большое тело запроса'
            : parserError.type === 'entity.parse.failed'
              ? 'Некорректный JSON в теле запроса'
              : 'Не удалось обработать тело запроса',
        details: [{ field: 'body', message: 'Тело запроса не удалось разобрать' }],
      },
    };
  } else {
    req.log.error(err);
  }

  res.status(status).json(body);
};
