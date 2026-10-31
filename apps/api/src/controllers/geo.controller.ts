import type { RequestHandler } from 'express';
import {
  geoMemoryQuerySchema,
  geoNearbyQuerySchema,
  geoPlaceQuerySchema,
  geoSettingsBodySchema,
} from '@volna/shared';
import * as geo from '../services/geo.service.js';

/** Все ответы гео-памяти приватные. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};

export const getSettings: RequestHandler = async (req, res) => {
  res.json({ data: await geo.getGeoSettings(req.user!.id) });
};
export const putSettings: RequestHandler = async (req, res) => {
  const body = geoSettingsBodySchema.parse(req.body ?? {});
  res.json({ data: await geo.putGeoSettings(req.user!.id, body) });
};
export const getClusters: RequestHandler = async (req, res) => {
  const { places, meta } = await geo.getGeoClusters(req.user!.id, geoMemoryQuerySchema.parse(req.query));
  res.json({ data: { places }, meta });
};
export const getPlace: RequestHandler = async (req, res) => {
  res.json(await geo.getGeoPlaceTracks(req.user!.id, geoPlaceQuerySchema.parse(req.query)));
};
export const getNearby: RequestHandler = async (req, res) => {
  res.json({ data: await geo.getGeoNearby(req.user!.id, geoNearbyQuerySchema.parse(req.query)) });
};
export const erase: RequestHandler = async (req, res) => {
  await geo.eraseGeoMemory(req.user!.id);
  res.status(204).end();
};
export const exportAll: RequestHandler = async (req, res) => {
  const body = await geo.exportGeoMemory(req.user!.id);
  res.set('Content-Disposition', 'attachment; filename="volna-geo-memory.json"').json(body);
};
