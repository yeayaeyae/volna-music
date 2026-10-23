import type { RequestHandler } from 'express';
import {
  uiSettingsSchema,
  type ApiSuccess,
  type SettingsMeta,
  type SettingsResponse,
} from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import * as settingsService from '../services/settings.service.js';

const MAX_BODY_BYTES = 4 * 1024;

export const getSettings: RequestHandler = async (req, res) => {
  const { settings, isDefault } = await settingsService.getSettings(req.user!.id);
  const body: ApiSuccess<SettingsResponse, SettingsMeta> = {
    data: { settings },
    meta: { isDefault },
  };
  res.json(body);
};

export const putSettings: RequestHandler = async (req, res) => {
  const raw: unknown = req.body ?? {};
  if (Buffer.byteLength(JSON.stringify(raw), 'utf8') > MAX_BODY_BYTES) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Проверьте введённые данные', [
      { field: 'body', message: 'Настройки не должны превышать 4 КБ' },
    ]);
  }
  const input = uiSettingsSchema.parse(raw);
  const settings = await settingsService.saveSettings(req.user!.id, input);
  const body: ApiSuccess<SettingsResponse, SettingsMeta> = {
    data: { settings },
    meta: { isDefault: false },
  };
  res.json(body);
};
