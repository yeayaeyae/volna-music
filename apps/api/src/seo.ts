import { genreNameRu } from '@volna/shared';
import { loadAlbums, loadArtists } from './services/catalog-mapper.js';
import { select } from './services/catalog-sql.js';
import { loadPlaylists } from './services/playlists.service.js';

/**
 * SEO и шаринг в режиме SERVE_WEB (docs/API.md, раздел SEO): подстановка title, description,
 * Open Graph и Twitter-тегов в index.html для `/`, `/artist/:slug`, `/album/:id`,
 * `/playlist/:id` (только публичные) и `/genre/:slug`. Данные из БД, значения экранируются,
 * результат кэшируется на 5 минут; любая ошибка - обычный index.html (вызывающий код).
 */

export const SEO_CACHE_TTL_MS = 5 * 60 * 1000;
const SEO_CACHE_MAX = 500;
const MAX_INT4 = 2_147_483_647;

export const DEFAULT_TITLE = 'Volna — слушайте музыку онлайн';
export const DEFAULT_DESCRIPTION =
  'Volna — стриминговый сервис: каталог музыки под свободными лицензиями, плейлисты, подборки и перенос музыки с других сервисов.';
export const DEFAULT_IMAGE_PATH = '/og-image.png';

export interface SeoMeta {
  title: string;
  description: string;
  /** путь на нашем сайте (для canonical и og:url), начинается с «/» */
  path: string;
  /** путь картинки на нашем сайте; нет - картинка по умолчанию */
  imagePath?: string | null;
  type: 'website' | 'music.song' | 'profile' | 'music.album' | 'music.playlist';
}

const TEMPLATE_FIELDS =
  /<meta\s+[^>]*?(?:name|property)\s*=\s*["'](?:description|og:[^"']*|twitter:[^"']*)["'][^>]*>\s*/gi;
const CANONICAL = /<link\s+[^>]*?rel\s*=\s*["']canonical["'][^>]*>\s*/gi;
const TITLE_TAG = /<title>[\s\S]*?<\/title>\s*/i;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Обрезает по границе слова, добавляя «…». */
export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if ([...clean].length <= max) return clean;
  const cut = [...clean].slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
}

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const tracksWord = (n: number) => `${n} ${plural(n, 'трек', 'трека', 'треков')}`;

/** Подставляет теги в шаблон; null, если в шаблоне нет `</head>`. */
export function renderSeo(template: string, meta: SeoMeta, origin: string): string | null {
  if (!/<\/head>/i.test(template)) return null;
  const base = origin.replace(/\/+$/, '');
  const url = `${base}${meta.path === '/' ? '/' : meta.path.replace(/\/+$/, '')}`;
  const isDefaultImage = !meta.imagePath;
  const imagePath = meta.imagePath ?? DEFAULT_IMAGE_PATH;
  const image = /^https:\/\//i.test(imagePath) ? imagePath : `${base}${imagePath}`;
  const e = escapeHtml;
  const tags = [
    `<title>${e(meta.title)}</title>`,
    `<meta name="description" content="${e(meta.description)}" />`,
    `<link rel="canonical" href="${e(url)}" />`,
    `<meta property="og:type" content="${e(meta.type)}" />`,
    `<meta property="og:site_name" content="Volna" />`,
    `<meta property="og:locale" content="ru_RU" />`,
    `<meta property="og:title" content="${e(meta.title)}" />`,
    `<meta property="og:description" content="${e(meta.description)}" />`,
    `<meta property="og:url" content="${e(url)}" />`,
    `<meta property="og:image" content="${e(image)}" />`,
    ...(isDefaultImage
      ? [
          `<meta property="og:image:width" content="1200" />`,
          `<meta property="og:image:height" content="630" />`,
        ]
      : []),
    `<meta name="twitter:card" content="${isDefaultImage ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${e(meta.title)}" />`,
    `<meta name="twitter:description" content="${e(meta.description)}" />`,
    `<meta name="twitter:image" content="${e(image)}" />`,
  ].join('\n    ');

  return template
    .replace(TITLE_TAG, '')
    .replace(TEMPLATE_FIELDS, '')
    .replace(CANONICAL, '')
    .replace(/<\/head>/i, () => `    ${tags}\n  </head>`);
}

const DEFAULT_META: SeoMeta = {
  title: DEFAULT_TITLE,
  description: DEFAULT_DESCRIPTION,
  path: '/',
  type: 'website',
};

function parseId(raw: string): number | null {
  if (!/^[1-9]\d{0,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= MAX_INT4 ? n : null;
}

function parseSlug(raw: string): string | null {
  try {
    const slug = decodeURIComponent(raw);
    return slug.length > 0 && slug.length <= 255 && !slug.includes('\u0000') ? slug : null;
  } catch {
    return null;
  }
}

/** Метаданные страницы по пути; null - страница без особых тегов (или объекта нет / он закрыт). */
export async function resolveSeo(pathname: string): Promise<SeoMeta | null> {
  if (pathname === '/' || pathname === '') return DEFAULT_META;
  const match = /^\/(artist|album|playlist|genre)\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  const [, kind, param] = match as unknown as [string, string, string];
  const path = `/${kind}/${param}`;

  if (kind === 'artist') {
    const slug = parseSlug(param);
    if (!slug) return null;
    const rows = await select<{ id: number }>(
      'SELECT id FROM artists WHERE slug = :slug AND deleted_at IS NULL',
      { slug },
    );
    const [artist] = rows[0] ? await loadArtists([rows[0].id], false) : [];
    if (!artist) return null;
    const bio = artist.bio ? truncate(artist.bio, 200) : '';
    return {
      title: `${artist.name} — слушать на Volna`,
      description:
        bio ||
        (artist.trackCount > 0
          ? `Слушайте ${artist.name} на Volna: ${tracksWord(artist.trackCount)}, альбомы и подборки.`
          : `Страница артиста ${artist.name} на Volna.`),
      path,
      imagePath: artist.avatarUrl,
      type: 'profile',
    };
  }

  if (kind === 'album') {
    const id = parseId(param);
    if (id === null) return null;
    const [album] = await loadAlbums([id]);
    if (!album) return null;
    return {
      title: `${album.title} — ${album.artist.name}`,
      description: `Альбом «${album.title}», ${album.artist.name}: ${tracksWord(album.trackCount)}. Слушайте на Volna.`,
      path,
      imagePath: album.coverUrl,
      type: 'music.album',
    };
  }

  if (kind === 'playlist') {
    const id = parseId(param);
    if (id === null) return null;
    const rows = await select<{ id: number; description: string | null }>(
      'SELECT id, description FROM playlists WHERE id = :id AND is_public',
      { id },
    );
    if (!rows[0]) return null; // приватный и несуществующий - без подстановки
    const [playlist] = await loadPlaylists([id]);
    if (!playlist) return null;
    const own = rows[0].description ? truncate(rows[0].description, 200) : '';
    return {
      title: `${playlist.title} — плейлист на Volna`,
      description:
        own ||
        `Плейлист «${playlist.title}» от ${playlist.owner.displayName}: ${tracksWord(playlist.trackCount)}.`,
      path,
      imagePath: playlist.coverUrl,
      type: 'music.playlist',
    };
  }

  const slug = parseSlug(param);
  if (!slug) return null;
  const genre = (
    await select<{ slug: string; name: string }>(
      'SELECT slug, name FROM genres WHERE slug = :slug',
      { slug },
    )
  )[0];
  if (!genre) return null;
  const name = genreNameRu(genre.slug, genre.name);
  return {
    title: `${name} — музыка на Volna`,
    description: `Треки жанра «${name}» на Volna: слушайте популярное и новое.`,
    path,
    type: 'website',
  };
}

interface CacheEntry {
  expires: number;
  /** готовый HTML; null - обычный index.html */
  html: string | null;
}

export interface SeoRenderer {
  /** HTML со вставленными тегами или null (отдать обычный index.html). Ошибки не бросает. */
  render(pathname: string): Promise<string | null>;
}

export function createSeoRenderer(options: {
  template: string;
  origin: string;
  ttlMs?: number;
  now?: () => number;
  resolve?: (pathname: string) => Promise<SeoMeta | null>;
}): SeoRenderer {
  const ttl = options.ttlMs ?? SEO_CACHE_TTL_MS;
  const now = options.now ?? Date.now;
  const resolve = options.resolve ?? resolveSeo;
  const cache = new Map<string, CacheEntry>();

  return {
    async render(pathname) {
      const key = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
      const hit = cache.get(key);
      if (hit && hit.expires > now()) return hit.html;
      let html: string | null;
      try {
        const meta = await resolve(key);
        html = meta ? renderSeo(options.template, meta, options.origin) : null;
      } catch {
        // БД недоступна и т. п.: обычный index.html, ошибку не кэшируем
        return null;
      }
      if (cache.size >= SEO_CACHE_MAX) cache.delete(cache.keys().next().value!);
      cache.set(key, { html, expires: now() + ttl });
      return html;
    },
  };
}
