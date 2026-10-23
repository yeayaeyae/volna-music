import type { RequestHandler } from 'express';
import {
  uiSettingsSchema,
  type ApiSuccess,
  type SettingsMeta,
  type SettingsResponse,
} from '@volna/shared';
import * as settingsService from '../services/settings.service.js';

export const getSettings: RequestHandler = async (req, res) => {
  const { settings, isDefault } = await settingsService.getSettings(req.user!.id);
  const body: ApiSuccess<SettingsResponse, SettingsMeta> = {
    data: { settings },
    meta: { isDefault },
  };
  res.json(body);
};

// лимит 4 КБ по сырому телу обеспечивает settingsBodyParser (middleware/body.ts)
export const putSettings: RequestHandler = async (req, res) => {
  const input = uiSettingsSchema.parse(req.body ?? {});
  const settings = await settingsService.saveSettings(req.user!.id, input);
  const body: ApiSuccess<SettingsResponse, SettingsMeta> = {
    data: { settings },
    meta: { isDefault: false },
  };
  res.json(body);
};
