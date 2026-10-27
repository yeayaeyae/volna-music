import { Router } from 'express';
import * as library from '../controllers/library.controller.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';

/** Плейлисты (docs/API.md, раздел Library). Монтируется на `/api/playlists`. */
export function createPlaylistsRouter(): Router {
  const router = Router();

  router.post('/', requireAuth, library.createPlaylist);
  // публичный плейлист открывается и гостю; приватный - только владельцу
  router.get('/:id', optionalAuth, library.getPlaylist);
  router.patch('/:id', requireAuth, library.updatePlaylist);
  router.delete('/:id', requireAuth, library.deletePlaylist);
  router.post('/:id/tracks', requireAuth, library.addPlaylistTrack);
  router.put('/:id/tracks/order', requireAuth, library.reorderPlaylistTracks);
  router.delete('/:id/tracks/:entryId', requireAuth, library.removePlaylistTrack);

  return router;
}
