import type { RequestHandler, Response } from 'express';
import { z } from 'zod';
import {
  albumsQuerySchema,
  artistsQuerySchema,
  genresQuerySchema,
  genreTracksQuerySchema,
  idParamSchema,
  searchQuerySchema,
  slugParamSchema,
  SEARCH_TYPES,
  tracksQuerySchema,
  type ApiSuccess,
  type LyricsDto,
  type PageMeta,
  type SearchMeta,
  type TotalMeta,
} from '@volna/shared';
import * as albums from '../services/albums.service.js';
import * as artists from '../services/artists.service.js';
import * as genres from '../services/genres.service.js';
import * as lyrics from '../services/lyrics.service.js';
import * as home from '../services/home.service.js';
import * as search from '../services/search.service.js';
import * as tracks from '../services/tracks.service.js';

/** Публичные списки каталога кэшируются на минуту (только успешные ответы). */
export const CATALOG_CACHE_CONTROL = 'public, max-age=60';

function send<T, M = undefined>(res: Response, data: T, meta?: M): void {
  const body: ApiSuccess<T, M> = meta === undefined ? { data } : { data, meta };
  res.set('Cache-Control', CATALOG_CACHE_CONTROL).json(body);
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

const idsQuerySchema = z.object({
  ids: z
    .string()
    .regex(/^\d{1,10}(,\d{1,10}){0,49}$/, 'ids: от 1 до 50 целых id через запятую'),
});

export const listTracks: RequestHandler = async (req, res) => {
  if (req.query.ids !== undefined) {
    const ids = idsQuerySchema.parse(req.query).ids.split(',').map(Number);
    const items = await tracks.listTracksByIds(ids);
    send(res, items, { page: 1, limit: ids.length, total: items.length });
    return;
  }
  const { page, limit, sort, genre, artist, album } = tracksQuerySchema.parse(req.query);
  sendPage(res, await tracks.listTracks({ genre, artist, album }, sort, page, limit), page, limit);
};

export const getTrack: RequestHandler = async (req, res) => {
  const { id } = idParamSchema.parse(req.params);
  send(res, await tracks.getTrack(id));
};

/** Текст песни меняется редко: кэш 5 минут (только успешные ответы). */
export const LYRICS_CACHE_CONTROL = 'public, max-age=300';

export const getTrackLyrics: RequestHandler = async (req, res) => {
  const { id } = idParamSchema.parse(req.params);
  const body: ApiSuccess<LyricsDto> = { data: await lyrics.getLyrics(id) };
  res.set('Cache-Control', LYRICS_CACHE_CONTROL).json(body);
};

export const listAlbums: RequestHandler = async (req, res) => {
  const { page, limit, sort, artist } = albumsQuerySchema.parse(req.query);
  sendPage(res, await albums.listAlbums({ artist }, sort, page, limit), page, limit);
};

export const getAlbum: RequestHandler = async (req, res) => {
  const { id } = idParamSchema.parse(req.params);
  send(res, await albums.getAlbum(id));
};

export const listArtists: RequestHandler = async (req, res) => {
  const { page, limit, sort } = artistsQuerySchema.parse(req.query);
  sendPage(res, await artists.listArtists(sort, page, limit), page, limit);
};

export const getArtist: RequestHandler = async (req, res) => {
  const { slug } = slugParamSchema.parse(req.params);
  send(res, await artists.getArtist(slug));
};

export const listGenres: RequestHandler = async (req, res) => {
  const { all } = genresQuerySchema.parse(req.query);
  const items = await genres.listGenres(all);
  const meta: TotalMeta = { total: items.length };
  send(res, items, meta);
};

export const listGenreTracks: RequestHandler = async (req, res) => {
  const { slug } = slugParamSchema.parse(req.params);
  const { page, limit, sort } = genreTracksQuerySchema.parse(req.query);
  sendPage(res, await genres.listGenreTracks(slug, sort, page, limit), page, limit);
};

export const searchCatalog: RequestHandler = async (req, res) => {
  const { q, type, limit } = searchQuerySchema.parse(req.query);
  const { result, jamendo, audius, deezer } = await search.searchWithLive({
    q,
    types: type ?? [...SEARCH_TYPES],
    limit,
  });
  const meta: SearchMeta = { q, limit, ...(jamendo && { jamendo }), ...(audius && { audius }), ...(deezer && { deezer }) };
  send(res, result, meta);
};

export const getHome: RequestHandler = async (_req, res) => {
  send(res, await home.getHome());
};
