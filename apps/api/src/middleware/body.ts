import express, { type RequestHandler } from 'express';
import { HttpError } from './errors.js';

export const SETTINGS_BODY_LIMIT = '4kb';

const jsonParser = express.json({ limit: SETTINGS_BODY_LIMIT });

/** Разбор тела настроек с лимитом 4 КБ по сырому телу; превышение - 400 VALIDATION_ERROR (docs/API.md). */
export const settingsBodyParser: RequestHandler = (req, res, next) => {
  jsonParser(req, res, (err?: unknown) => {
    if ((err as { type?: string } | undefined)?.type === 'entity.too.large') {
      next(
        new HttpError(400, 'VALIDATION_ERROR', 'Проверьте введённые данные', [
          { field: 'body', message: 'Настройки не должны превышать 4 КБ' },
        ]),
      );
      return;
    }
    next(err);
  });
};

/**
 * Тело import/*: содержимое списка до 1 МБ (поле content, проверяется схемой), а в JSON оно
 * раздувается экранированием, поэтому сырое тело разрешено до 2 МБ.
 */
export const IMPORT_BODY_LIMIT = '2mb';

export const importBodyParser: RequestHandler = express.json({ limit: IMPORT_BODY_LIMIT });
