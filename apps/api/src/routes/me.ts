import { Router } from 'express';
import { getGalaxy } from '../controllers/galaxy.controller.js';
import * as geo from '../controllers/geo.controller.js';
import * as library from '../controllers/library.controller.js';
import * as settings from '../controllers/settings.controller.js';
import { requireAuth } from '../middleware/auth.js';

export const meRouter = Router();

meRouter.use(requireAuth);
meRouter.get('/settings', settings.getSettings);
meRouter.put('/settings', settings.putSettings);

// лайки / подписки / сохранённое: /me/likes/{tracks,albums,artists,playlists}
for (const kind of library.likeKinds) {
  const h = library.likeHandlers(kind);
  meRouter.get(`/likes/${kind}`, h.list);
  meRouter.post(`/likes/${kind}/check`, h.check);
  meRouter.put(`/likes/${kind}/:id`, h.put);
  meRouter.delete(`/likes/${kind}/:id`, h.remove);
}

meRouter.get('/collection', library.getCollection);
meRouter.get('/playlists', library.listMyPlaylists);
meRouter.get('/history', library.getHistory);
meRouter.get('/galaxy', getGalaxy);

meRouter.use('/geo-memory', geo.noStore);
meRouter.get('/geo-memory/settings', geo.getSettings);
meRouter.put('/geo-memory/settings', geo.putSettings);
meRouter.get('/geo-memory/place', geo.getPlace);
meRouter.get('/geo-memory/nearby', geo.getNearby);
meRouter.get('/geo-memory/export', geo.exportAll);
meRouter.get('/geo-memory', geo.getClusters);
meRouter.delete('/geo-memory', geo.erase);
