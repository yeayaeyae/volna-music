import { Router } from 'express';
import * as controller from '../controllers/catalog.controller.js';

/**
 * Публичный каталог (docs/API.md, раздел Catalog и Search). Монтируется на `/api`.
 * `/tracks/:id/stream` обслуживает отдельный роутер (routes/stream.ts): путь `/tracks/:id`
 * его не перехватывает, Express сопоставляет маршруты целиком.
 */
export function createCatalogRouter(): Router {
  const router = Router();

  router.get('/tracks', controller.listTracks);
  router.get('/tracks/:id', controller.getTrack);
  router.get('/tracks/:id/lyrics', controller.getTrackLyrics);
  router.get('/albums', controller.listAlbums);
  router.get('/albums/:id', controller.getAlbum);
  router.get('/artists', controller.listArtists);
  router.get('/artists/:slug', controller.getArtist);
  router.get('/genres', controller.listGenres);
  router.get('/genres/:slug/tracks', controller.listGenreTracks);
  router.get('/search', controller.searchCatalog);
  router.get('/home', controller.getHome);

  return router;
}
