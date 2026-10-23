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

/** Ошибки body-parser (невалидный JSON, слишком большое тело) имеют status и type. */
function bodyParserError(err: unknown): { status: number; type: string } | null {
  if (typeof err !== 'object' || err === null) return null;
  const { status, type } = err as { status?: unknown; type?: unknown };
  if (typeof status === 'number' && typeof type === 'string' && type.startsWith('entity.')) {
    return { status, type };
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
  } else if (parserError) {
    status = parserError.status;
    body = {
      error: {
        code: 'VALIDATION_ERROR',
        message:
          parserError.type === 'entity.too.large'
            ? 'Слишком большое тело запроса'
            : 'Некорректный JSON в теле запроса',
        details: [{ field: 'body', message: 'Тело запроса не удалось разобрать' }],
      },
    };
  } else {
    req.log.error(err);
  }

  res.status(status).json(body);
};
