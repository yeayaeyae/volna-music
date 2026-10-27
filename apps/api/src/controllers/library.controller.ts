import type { RequestHandler, Response } from 'express';
import {
  addPlaylistTrackSchema,
  catalogPaginationSchema,
  createPlaylistSchema,
  idParamSchema,
  likesCheckSchema,
  playlistEntryParamsSchema,
  reorderPlaylistSchema,
  updatePlaylistSchema,
  LIKE_KINDS,
  type ApiSuccess,
  type LikeKind,
  type PageMeta,
} from '@volna/shared';
import * as collection from '../services/collection.service.js';
import * as history from '../services/history.service.js';
import * as likes from '../services/likes.service.js';
import * as playlists from '../services/playlists.service.js';

/** Личные данные: не кэшируются ни браузером, ни прокси. */
const NO_STORE = 'private, no-store';

function send<T, M = undefined>(res: Response, data: T, meta?: M, status = 200): void {
  const body: ApiSuccess<T, M> = meta === undefined ? { data } : { data, meta };
  res.status(status).set('Cache-Control', NO_STORE).json(body);
}

function sendPage<T>(
  res: Response,
  { items, total }: { items: T[]; total: number },
  page: number,
  limit: number,
): void {
  const meta: PageMeta = { page, limit, total };
  send(res, items, meta);
}

function noContent(res: Response): void {
  res.status(204).set('Cache-Control', NO_STORE).end();
}

// ---------- лайки ----------

export function likeHandlers(kind: LikeKind) {
  const put: RequestHandler = async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    await likes.putLike(kind, req.user!.id, id);
    noContent(res);
  };
  const remove: RequestHandler = async (req, res) => {
    const { id } = idParamSchema.parse(req.params);
    await likes.deleteLike(kind, req.user!.id, id);
    noContent(res);
  };
  const list: RequestHandler = async (req, res) => {
    const { page, limit } = catalogPaginationSchema.parse(req.query);
    sendPage(res, await likes.listLikes(kind, req.user!.id, page, limit), page, limit);
  };
  const check: RequestHandler = async (req, res) => {
    const { ids } = likesCheckSchema.parse(req.body ?? {});
    send(res, await likes.checkLikes(kind, req.user!.id, ids));
  };
  return { put, remove, list, check };
}

export const likeKinds: readonly LikeKind[] = LIKE_KINDS;

export const getCollection: RequestHandler = async (req, res) => {
  send(res, await collection.getCollection(req.user!.id));
};

export const getHistory: RequestHandler = async (req, res) => {
  const { page, limit } = catalogPaginationSchema.parse(req.query);
  sendPage(res, await history.listHistory(req.user!.id, page, limit), page, limit);
};

// ---------- плейлисты ----------

export const listMyPlaylists: RequestHandler = async (req, res) => {
  const { page, limit } = catalogPaginationSchema.parse(req.query);
  sendPage(res, await playlists.listOwnPlaylists(req.user!.id, page, limit), page, limit);
};

export const createPlaylist: RequestHandler = async (req, res) => {
  const input = createPlaylistSchema.parse(req.body ?? {});
  send(res, await playlists.createPlaylist(req.user!.id, input), undefined, 201);
};

export const getPlaylist: RequestHandler = async (req, res) => {
  const { id } = idParamSchema.parse(req.params);
  send(res, await playlists.getPlaylist(id, req.user?.id ?? null));
};

export const updatePlaylist: RequestHandler = async (req, res) => {
  const { id } = idParamSchema.parse(req.params);
  const patch = updatePlaylistSchema.parse(req.body ?? {});
  send(res, await playlists.updatePlaylist(id, req.user!.id, patch));
};

export const deletePlaylist: RequestHandler = async (req, res) => {
  const { id } = idParamSchema.parse(req.params);
  await playlists.deletePlaylist(id, req.user!.id);
  noContent(res);
};

export const addPlaylistTrack: RequestHandler = async (req, res) => {
  const { id } = idParamSchema.parse(req.params);
  const { trackId } = addPlaylistTrackSchema.parse(req.body ?? {});
  const { entry, created } = await playlists.addTrack(id, req.user!.id, trackId);
  send(res, entry, undefined, created ? 201 : 200);
};

export const removePlaylistTrack: RequestHandler = async (req, res) => {
  const { id, entryId } = playlistEntryParamsSchema.parse(req.params);
  await playlists.removeEntry(id, req.user!.id, entryId);
  noContent(res);
};

export const reorderPlaylistTracks: RequestHandler = async (req, res) => {
  const { id } = idParamSchema.parse(req.params);
  const { entryIds } = reorderPlaylistSchema.parse(req.body ?? {});
  await playlists.reorderEntries(id, req.user!.id, entryIds);
  noContent(res);
};
