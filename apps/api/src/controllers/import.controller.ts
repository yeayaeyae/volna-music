import type { RequestHandler, Response } from 'express';
import {
  importApplySchema,
  importLinkSchema,
  importMatchSchema,
  importParseSchema,
  parseImportContent,
  type ApiSuccess,
  type ImportParseMeta,
} from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { applyImport } from '../services/import-apply.service.js';
import { importFromLink } from '../services/import-link.service.js';
import { matchItems } from '../services/import-match.service.js';

/** Личные данные пользователя: не кэшируются. */
const NO_STORE = 'private, no-store';

function send<T, M = undefined>(res: Response, data: T, meta?: M): void {
  const body: ApiSuccess<T, M> = meta === undefined ? { data } : { data, meta };
  res.status(200).set('Cache-Control', NO_STORE).json(body);
}

export const parse: RequestHandler = (req, res) => {
  const { source, content } = importParseSchema.parse(req.body ?? {});
  const result = parseImportContent(source, content);
  if (result.problem === 'no_header') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Проверьте введённые данные', [
      {
        field: 'content',
        message:
          'Не удалось определить колонки CSV: нужны заголовки с названием трека и исполнителем (например, «Track Name» и «Artist Name(s)» или «Название» и «Исполнитель»)',
      },
    ]);
  }
  const meta: ImportParseMeta = {
    total: result.items.length,
    skipped: result.skipped,
    truncated: result.truncated,
  };
  send(res, { items: result.items }, meta);
};

export const link: RequestHandler = async (req, res) => {
  const { url } = importLinkSchema.parse(req.body ?? {});
  const { result, meta } = await importFromLink(url);
  send(res, result, meta);
};

export const match: RequestHandler = async (req, res) => {
  const { items, lookupJamendo, lookupExternal } = importMatchSchema.parse(req.body ?? {});
  const { results, meta } = await matchItems(items, { lookupJamendo, lookupExternal });
  send(res, results, meta);
};

export const apply: RequestHandler = async (req, res) => {
  const input = importApplySchema.parse(req.body ?? {});
  const result = await applyImport(req.user!.id, input);
  send(res, result);
};
