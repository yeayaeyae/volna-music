import { z } from 'zod';
import type { ContentSourceDto } from './catalog.js';

// Музыкальная галактика (контракт: docs/API.md, раздел Galaxy).

export const GALAXY_MAX_STARS = 5000;
export const GALAXY_MAX_EDGES_PER_STAR = 3;

export const galaxyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(GALAXY_MAX_STARS).default(GALAXY_MAX_STARS),
});

export interface GalaxyTrackDto {
  id: number;
  title: string;
  artist: { id: number; name: string };
  coverThumbUrl: string | null;
  source: ContentSourceDto;
  /** только `deezer` */
  isPreview?: boolean;
}

export interface GalaxyStarDto {
  track: GalaxyTrackDto;
  plays: number;
  lastPlayedAt: string | null;
  genre: string | null;
  liked: boolean;
  constellationId: string;
}

export type GalaxyEdgeKind = 'listen' | 'artist' | 'playlist';

export interface GalaxyEdgeDto {
  a: number;
  b: number;
  weight: number;
  kind: GalaxyEdgeKind;
}

export interface GalaxyConstellationDto {
  id: string;
  genre: string | null;
  name: string;
  starCount: number;
}

export interface GalaxyArtistClusterDto {
  artistId: number;
  name: string;
  constellationId: string;
  starCount: number;
}

export interface GalaxyNebulaDto {
  id: number;
  title: string;
  trackIds: number[];
}

export interface GalaxyDto {
  stars: GalaxyStarDto[];
  edges: GalaxyEdgeDto[];
  constellations: GalaxyConstellationDto[];
  artistClusters: GalaxyArtistClusterDto[];
  nebulae: GalaxyNebulaDto[];
}

export interface GalaxyMeta {
  total: number;
  returned: number;
  truncated: boolean;
  generatedAt: string;
}
