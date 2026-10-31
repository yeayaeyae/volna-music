import {
  GALAXY_MAX_EDGES_PER_STAR,
  genreNameRu,
  type ContentSourceDto,
  type GalaxyArtistClusterDto,
  type GalaxyConstellationDto,
  type GalaxyDto,
  type GalaxyEdgeDto,
  type GalaxyMeta,
  type GalaxyNebulaDto,
  type GalaxyStarDto,
} from '@volna/shared';
import { coverThumbUrl } from '../lib/urls.js';
import { select, trackVisible } from './catalog-sql.js';

/**
 * Данные «Музыкальной галактики»: звёзды = треки из лайков, истории (365 дней) и собственных
 * плейлистов пользователя; рёбра, созвездия (по жанру), кластеры артистов и туманности (плейлисты)
 * считаются в памяти по готовым выборкам - фиксированное число запросов.
 */

const OTHER = 'other';

interface StarRow {
  id: number;
  title: string;
  source: ContentSourceDto;
  artist_id: number | null;
  artist_name: string | null;
  genre_slug: string | null;
  genre_name: string | null;
  cover_key: string | null;
  cover_thumb_key: string | null;
  cover_url_external: string | null;
  cover_thumb_url_external: string | null;
  plays: number;
  last_played_at: Date | null;
  liked: boolean;
  total: number;
}

const STARS_SQL = `
  WITH cand AS (
    SELECT track_id FROM likes WHERE user_id = :userId AND value = 1
    UNION
    SELECT track_id FROM listens
     WHERE user_id = :userId AND listened_at > now() - interval '365 days'
    UNION
    SELECT pt.track_id FROM playlist_tracks pt JOIN playlists p ON p.id = pt.playlist_id
     WHERE p.owner_id = :userId
  ), st AS (
    SELECT track_id, count(*)::int AS plays, max(listened_at) AS last_played_at
      FROM listens WHERE user_id = :userId GROUP BY track_id
  )
  SELECT t.id, t.title, t.source, ma.id AS artist_id, ma.name AS artist_name,
         g.slug AS genre_slug, g.name AS genre_name,
         al.cover_key, al.cover_thumb_key, al.cover_url_external, al.cover_thumb_url_external,
         COALESCE(st.plays, 0) AS plays, st.last_played_at,
         EXISTS (SELECT 1 FROM likes lk WHERE lk.user_id = :userId AND lk.track_id = t.id AND lk.value = 1) AS liked,
         (count(*) OVER ())::int AS total
    FROM cand c
    JOIN tracks t ON t.id = c.track_id AND ${trackVisible('t')}
    LEFT JOIN albums al ON al.id = t.album_id
    LEFT JOIN LATERAL (
      SELECT a.id, a.name FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
       WHERE ta.track_id = t.id AND ta.role = 'main' AND a.deleted_at IS NULL
       ORDER BY ta.created_at, a.id LIMIT 1) ma ON true
    LEFT JOIN LATERAL (
      SELECT g2.slug, g2.name FROM track_genres tg JOIN genres g2 ON g2.id = tg.genre_id
       WHERE tg.track_id = t.id ORDER BY lower(g2.name), g2.id LIMIT 1) g ON true
    LEFT JOIN st ON st.track_id = t.id
   ORDER BY COALESCE(st.plays, 0) DESC, st.last_played_at DESC NULLS LAST, liked DESC, t.id
   LIMIT :limit`;

const PAIRS_SQL = `
  WITH seq AS (
    SELECT track_id, listened_at,
           lag(track_id) OVER w AS prev, lag(listened_at) OVER w AS prev_at
      FROM listens
     WHERE user_id = :userId AND listened_at > now() - interval '365 days'
    WINDOW w AS (ORDER BY listened_at, id)
  )
  SELECT least(prev, track_id) AS a, greatest(prev, track_id) AS b, count(*)::int AS weight
    FROM seq
   WHERE prev IS NOT NULL AND prev <> track_id AND listened_at - prev_at <= interval '30 minutes'
   GROUP BY 1, 2
   ORDER BY weight DESC, a, b
   LIMIT 50000`;

const PLAYLISTS_SQL = `
  SELECT p.id, p.title, pt.track_id
    FROM playlists p JOIN playlist_tracks pt ON pt.playlist_id = p.id
   WHERE p.owner_id = :userId
   ORDER BY p.id, pt.position, pt.id`;

export async function buildGalaxy(
  userId: number,
  limit: number,
): Promise<{ data: GalaxyDto; meta: GalaxyMeta }> {
  const rows = await select<StarRow>(STARS_SQL, { userId, limit });
  const meta = (total: number, returned: number): GalaxyMeta => ({
    total,
    returned,
    truncated: total > returned,
    generatedAt: new Date().toISOString(),
  });
  if (rows.length === 0) {
    return {
      data: { stars: [], edges: [], constellations: [], artistClusters: [], nebulae: [] },
      meta: meta(0, 0),
    };
  }

  const [pairs, plRows] = await Promise.all([
    select<{ a: number; b: number; weight: number }>(PAIRS_SQL, { userId }),
    select<{ id: number; title: string; track_id: number }>(PLAYLISTS_SQL, { userId }),
  ]);

  const rank = new Map<number, number>();
  rows.forEach((row, i) => rank.set(row.id, i));

  const stars: GalaxyStarDto[] = rows.map((row) => ({
    track: {
      id: row.id,
      title: row.title,
      artist: { id: row.artist_id ?? 0, name: row.artist_name ?? '' },
      coverThumbUrl:
        coverThumbUrl(row.cover_thumb_key, row.cover_key) ??
        row.cover_thumb_url_external ??
        row.cover_url_external,
      source: row.source,
      ...(row.source === 'deezer' && { isPreview: true }),
    },
    plays: row.plays,
    lastPlayedAt: row.last_played_at ? row.last_played_at.toISOString() : null,
    genre: row.genre_slug,
    liked: row.liked,
    constellationId: row.genre_slug ?? OTHER,
  }));

  // туманности
  const nebulaMap = new Map<number, GalaxyNebulaDto>();
  for (const r of plRows) {
    if (!rank.has(r.track_id)) continue;
    let n = nebulaMap.get(r.id);
    if (!n) nebulaMap.set(r.id, (n = { id: r.id, title: r.title, trackIds: [] }));
    n.trackIds.push(r.track_id);
  }
  const nebulae = [...nebulaMap.values()];

  // рёбра: кандидаты по приоритету kind, затем вес
  const candidates: GalaxyEdgeDto[] = [];
  for (const p of pairs) {
    if (rank.has(p.a) && rank.has(p.b)) {
      candidates.push({ a: p.a, b: p.b, weight: p.weight, kind: 'listen' });
    }
  }
  const chain = (ids: number[], kind: 'artist' | 'playlist') => {
    const sorted = [...new Set(ids)].sort((x, y) => rank.get(x)! - rank.get(y)!);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const [x, y] = [sorted[i]!, sorted[i + 1]!];
      candidates.push({ a: Math.min(x, y), b: Math.max(x, y), weight: 1, kind });
    }
  };
  const byArtist = new Map<number, number[]>();
  for (const row of rows) {
    if (row.artist_id === null) continue;
    const list = byArtist.get(row.artist_id);
    if (list) list.push(row.id);
    else byArtist.set(row.artist_id, [row.id]);
  }
  for (const ids of byArtist.values()) chain(ids, 'artist');
  for (const n of nebulae) chain(n.trackIds, 'playlist');

  const degree = new Map<number, number>();
  const seen = new Set<string>();
  const edges: GalaxyEdgeDto[] = [];
  for (const e of candidates) {
    const key = `${e.a}:${e.b}`;
    if (seen.has(key)) continue;
    if ((degree.get(e.a) ?? 0) >= GALAXY_MAX_EDGES_PER_STAR) continue;
    if ((degree.get(e.b) ?? 0) >= GALAXY_MAX_EDGES_PER_STAR) continue;
    seen.add(key);
    degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
    degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
    edges.push(e);
  }

  // созвездия и кластеры артистов
  const genreNames = new Map<string, string>();
  const cCount = new Map<string, number>();
  const clusters = new Map<string, GalaxyArtistClusterDto>();
  rows.forEach((row, i) => {
    const cid = stars[i]!.constellationId;
    cCount.set(cid, (cCount.get(cid) ?? 0) + 1);
    if (row.genre_slug && !genreNames.has(cid)) {
      genreNames.set(cid, genreNameRu(row.genre_slug, row.genre_name ?? row.genre_slug));
    }
    if (row.artist_id !== null) {
      const key = `${cid}|${row.artist_id}`;
      const c = clusters.get(key);
      if (c) c.starCount++;
      else {
        clusters.set(key, {
          artistId: row.artist_id,
          name: row.artist_name ?? '',
          constellationId: cid,
          starCount: 1,
        });
      }
    }
  });
  const constellations: GalaxyConstellationDto[] = [...cCount.entries()]
    .map(([id, starCount]) => ({
      id,
      genre: id === OTHER ? null : id,
      name: id === OTHER ? 'Остальные' : (genreNames.get(id) ?? id),
      starCount,
    }))
    .sort((x, y) => y.starCount - x.starCount || (x.id < y.id ? -1 : 1));
  const artistClusters = [...clusters.values()]
    .filter((c) => c.starCount >= 2)
    .sort((x, y) => y.starCount - x.starCount || x.artistId - y.artistId);

  return {
    data: { stars, edges, constellations, artistClusters, nebulae },
    meta: meta(rows[0]!.total, rows.length),
  };
}
