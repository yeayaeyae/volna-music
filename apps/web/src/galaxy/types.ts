import type { GalaxyDto, GalaxyMeta } from '@volna/shared';

export type { GalaxyDto, GalaxyMeta };

/** Плоский вид звезды для раскладки/рендера, собирается из `GalaxyStarDto` (`toGalaxyData`). */
export interface GalaxyStar {
  trackId: number;
  title: string;
  artistId: number;
  artistName: string;
  primaryGenre: string;
  listens: number;
  lastListenedAt: string | null;
  liked: boolean;
  playlistIds: number[];
  constellationId: string;
  coverUrl: string | null;
}

export interface GalaxyEdge {
  a: number;
  b: number;
  weight: number;
  kind: string;
}

export interface GalaxyData {
  stars: GalaxyStar[];
  edges: GalaxyEdge[];
  constellations: GalaxyDto['constellations'];
}

export function toGalaxyData(dto: GalaxyDto): GalaxyData {
  const playlists = new Map<number, number[]>();
  for (const n of dto.nebulae)
    for (const id of n.trackIds) (playlists.get(id) ?? playlists.set(id, []).get(id)!).push(n.id);
  return {
    stars: dto.stars.map((s) => ({
      trackId: s.track.id,
      title: s.track.title,
      artistId: s.track.artist.id,
      artistName: s.track.artist.name,
      primaryGenre: s.genre ?? 'other',
      listens: s.plays,
      lastListenedAt: s.lastPlayedAt,
      liked: s.liked,
      playlistIds: playlists.get(s.track.id) ?? [],
      constellationId: s.constellationId,
      coverUrl: s.track.coverThumbUrl,
    })),
    edges: dto.edges,
    constellations: dto.constellations,
  };
}

/** Результат раскладки: координаты по индексу звезды + агрегаты для подписей и туманностей. */
export interface GalaxyLayout {
  xs: Float32Array;
  ys: Float32Array;
  constellationCenters: { id: string; x: number; y: number; r: number }[];
  nebulae: { playlistId: number; x: number; y: number; r: number }[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}
