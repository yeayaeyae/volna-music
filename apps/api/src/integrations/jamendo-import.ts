import { LYRICS_MAX_BYTES, genreNameRu } from '@volna/shared';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import { BUCKETS } from '../media/storage.js';
import type { Storage } from '../media/storage-types.js';
import { syncArtistAvatars } from './jamendo-enrich.js';
import {
  COVER_EXTENSIONS,
  MAX_AUDIO_BYTES,
  MAX_COVER_BYTES,
  downloadToStorage,
  isHttpUrl,
  thumbImageUrl,
} from './jamendo-files.js';
import {
  buildAttribution,
  isValidCalendarDate,
  parseCcLicense,
  parseJamendoTrack,
  type JamendoClient,
  type JamendoTrack,
} from './jamendo.js';

const MAX_GENRES_PER_TRACK = 3;

/** Теги Jamendo -> наши slug жанров (прочие теги см. mapGenreTag). */
const GENRE_ALIASES: Record<string, string> = {
  hiphop: 'hip-hop',
  'hip hop': 'hip-hop',
  rap: 'hip-hop',
  dance: 'electronic',
  house: 'electronic',
  techno: 'electronic',
  trance: 'electronic',
  electro: 'electronic',
  edm: 'electronic',
  chillout: 'lounge',
  downtempo: 'lounge',
  easylistening: 'lounge',
  'r&b': 'rnb',
  soul: 'rnb',
  orchestral: 'classical',
  cinematic: 'soundtrack',
  heavymetal: 'metal',
  hardrock: 'rock',
  punkrock: 'rock',
  alternativerock: 'rock',
  indierock: 'indie',
  singersongwriter: 'folk',
};

export interface ImportOptions {
  client: JamendoClient;
  sequelize: Sequelize;
  /** нужно для копирования обложек и аудио; без него (или при dryRun) файлы не качаются */
  storage?: Storage | null;
  /** теги Jamendo (жанры): каждый импортируется отдельным проходом */
  genres?: string[];
  /** режим «популярное»: один проход без жанрового фильтра (genres игнорируется), порядок - order */
  popular?: boolean;
  /** сколько подходящих треков принять на жанр */
  limit: number;
  order?: string;
  /** скачивать mp3 в хранилище (иначе сохраняется внешний audio_url) */
  copyAudio?: boolean;
  /** ничего не писать, только посчитать отчёт */
  dryRun?: boolean;
  pageSize?: number;
  /** предохранитель от бесконечного перебора страниц на жанр */
  maxPages?: number;
  fetch?: typeof fetch;
  log?: (message: string) => void;
}

export interface SkipReasons {
  /** нет CC-лицензии (пусто или чужая) */
  license: number;
  /** нет ссылки на аудио */
  noAudio: number;
  /** запись неполная (нет id, названия или артиста) */
  invalid: number;
}

export interface ImportReport {
  imported: number;
  updated: number;
  skipped: number;
  skippedReasons: SkipReasons;
  audioCopied: number;
  coversCopied: number;
  /** сохранённые превью обложек */
  thumbsCopied: number;
  /** сохранённые фото артистов */
  avatarsCopied: number;
  /** треки, не сохранённые из-за ошибки (остальные не затронуты) */
  failed: number;
  /** HTTP-запросов к Jamendo API */
  requests: number;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Тег Jamendo -> slug жанра. */
export function genreSlugFromTag(tag: string): string {
  const normalized = tag.trim().toLowerCase();
  return GENRE_ALIASES[normalized] ?? (slugify(normalized) || 'other');
}

/** Основные жанры каталога (seeders/*-genres.cjs): новые жанры из сырых тегов Jamendo не создаются. */
export const MAIN_GENRES = new Set([
  'rock', 'pop', 'hip-hop', 'electronic', 'jazz', 'classical', 'indie', 'metal',
  'ambient', 'lounge', 'folk', 'rnb', 'soundtrack', 'reggae', 'latin',
]);

const GENRE_KEYWORDS: Array<[string, string]> = [
  ['hip', 'hip-hop'], ['rap', 'hip-hop'], ['trap', 'hip-hop'],
  ['metal', 'metal'], ['indie', 'indie'], ['rock', 'rock'], ['punk', 'rock'], ['grunge', 'rock'],
  ['pop', 'pop'], ['electro', 'electronic'], ['techno', 'electronic'], ['house', 'electronic'],
  ['trance', 'electronic'], ['dubstep', 'electronic'], ['drum', 'electronic'], ['synth', 'electronic'],
  ['8bit', 'electronic'], ['chiptune', 'electronic'], ['edm', 'electronic'], ['dance', 'electronic'],
  ['jazz', 'jazz'], ['blues', 'jazz'], ['swing', 'jazz'], ['funk', 'rnb'], ['soul', 'rnb'],
  ['classic', 'classical'], ['piano', 'classical'], ['orchestr', 'classical'], ['opera', 'classical'],
  ['ambient', 'ambient'], ['newage', 'ambient'], ['meditat', 'ambient'], ['atmospher', 'ambient'],
  ['lounge', 'lounge'], ['chill', 'lounge'], ['downtempo', 'lounge'], ['bossa', 'lounge'],
  ['folk', 'folk'], ['country', 'folk'], ['acoustic', 'folk'], ['world', 'folk'],
  ['soundtrack', 'soundtrack'], ['cinemat', 'soundtrack'], ['score', 'soundtrack'],
  ['reggae', 'reggae'], ['ska', 'reggae'], ['dub', 'reggae'], ['latin', 'latin'], ['salsa', 'latin'],
];

/** Тег Jamendo -> основной жанр каталога или null, если близкого основного жанра нет. */
export function mapGenreTag(tag: string): string | null {
  const slug = genreSlugFromTag(tag);
  if (MAIN_GENRES.has(slug)) return slug;
  const normalized = tag.trim().toLowerCase().replace(/[^a-z0-9&]+/g, '');
  for (const [keyword, genre] of GENRE_KEYWORDS) {
    if (normalized.includes(keyword)) return genre;
  }
  return null;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Импорт CC-треков Jamendo в каталог. Идемпотентен по (source='jamendo', external_id) у артистов,
 * альбомов и треков; каждый трек сохраняется отдельной транзакцией, поэтому сбой одного трека не
 * портит остальные. Статус и дата публикации существующих треков не перезаписываются
 * (трек, снятый модератором, повторным импортом не возвращается в каталог).
 */
export async function importJamendo(options: ImportOptions): Promise<ImportReport> {
  const { client, sequelize } = options;
  const log = options.log ?? (() => undefined);
  const fetchImpl = options.fetch ?? fetch;
  const storage = options.dryRun ? null : (options.storage ?? null);
  const pageSize = Math.min(Math.max(1, options.pageSize ?? options.limit), 200);
  const maxPages = options.maxPages ?? 10;
  const report: ImportReport = {
    imported: 0,
    updated: 0,
    skipped: 0,
    skippedReasons: { license: 0, noAudio: 0, invalid: 0 },
    audioCopied: 0,
    coversCopied: 0,
    thumbsCopied: 0,
    avatarsCopied: 0,
    failed: 0,
    requests: 0,
  };
  const startRequests = client.requests;
  /** внешние id артистов, сохранённых в этом проходе (для фото) */
  const touchedArtists = new Set<string>();

  if (storage) await storage.init([BUCKETS.audio, BUCKETS.covers]);

  const passes: (string | null)[] = options.popular ? [null] : (options.genres ?? []);
  for (const tag of passes) {
    const requestedSlug = tag === null ? null : mapGenreTag(tag);
    let accepted = 0;
    let offset = 0;

    for (let page = 0; page < maxPages && accepted < options.limit; page++) {
      const { results } = await client.getTracks({
        ...(tag === null ? {} : { tags: tag }),
        limit: pageSize,
        offset,
        order: options.order,
      });
      if (results.length === 0) break;
      offset += results.length;

      for (const raw of results) {
        if (accepted >= options.limit) break;
        const track = parseJamendoTrack(raw);
        if (!track) {
          report.skipped += 1;
          report.skippedReasons.invalid += 1;
          continue;
        }
        const license = parseCcLicense(track.licenseCcUrl);
        if (!license) {
          report.skipped += 1;
          report.skippedReasons.license += 1;
          continue;
        }
        if (!isHttpUrl(track.audio)) {
          report.skipped += 1;
          report.skippedReasons.noAudio += 1;
          continue;
        }

        accepted += 1;
        try {
          const outcome = await saveTrack({
            track,
            license,
            requestedSlug,
            sequelize,
            storage,
            fetchImpl,
            copyAudio: Boolean(options.copyAudio),
            dryRun: Boolean(options.dryRun),
            log,
          });
          if (outcome.inserted) report.imported += 1;
          else report.updated += 1;
          if (outcome.audioCopied) report.audioCopied += 1;
          if (outcome.coverCopied) report.coversCopied += 1;
          if (outcome.thumbCopied) report.thumbsCopied += 1;
          touchedArtists.add(track.artistId);
        } catch (error) {
          report.failed += 1;
          log(
            `трек ${track.id}: не сохранён (${error instanceof Error ? error.message : 'ошибка'})`,
          );
        }
      }

      // Jamendo вернул меньше, чем просили: дальше треков нет
      if (results.length < pageSize) break;
    }
    log(tag === null ? `популярное: принято ${accepted}` : `жанр «${tag}»: принято ${accepted}`);
  }

  // фото артистов пачками (только для затронутых артистов без фото); сбой не отменяет импорт
  if (storage && touchedArtists.size > 0) {
    try {
      const avatars = await syncArtistAvatars({
        client,
        sequelize,
        storage,
        externalIds: [...touchedArtists],
        fetch: fetchImpl,
        log,
      });
      report.avatarsCopied = avatars.copied;
    } catch (error) {
      log(`фото артистов не скопированы (${error instanceof Error ? error.message : 'ошибка'})`);
    }
  }

  report.requests = client.requests - startRequests;
  return report;
}

export interface ImportedTrack {
  /** внешний id трека Jamendo */
  externalId: string;
  /** id трека в нашей БД */
  trackId: number;
  inserted: boolean;
}

/**
 * Сохраняет уже полученные «сырые» треки Jamendo тем же кодом, что и importJamendo (CC-лицензия и
 * аудиоссылка обязательны, идемпотентно по external_id, обложка и превью копируются в storage).
 * Нужен для точечного импорта найденного трека (подбор при переносе музыки).
 */
export async function importJamendoRecords(
  raws: unknown[],
  options: {
    sequelize: Sequelize;
    storage?: Storage | null;
    fetch?: typeof fetch;
    log?: (message: string) => void;
  },
): Promise<ImportedTrack[]> {
  const log = options.log ?? (() => undefined);
  const storage = options.storage ?? null;
  if (storage) await storage.init([BUCKETS.audio, BUCKETS.covers]);
  const saved: ImportedTrack[] = [];
  for (const raw of raws) {
    const track = parseJamendoTrack(raw);
    if (!track) continue;
    const license = parseCcLicense(track.licenseCcUrl);
    if (!license || !isHttpUrl(track.audio)) continue;
    try {
      const outcome = await saveTrack({
        track,
        license,
        requestedSlug: null,
        sequelize: options.sequelize,
        storage,
        fetchImpl: options.fetch ?? fetch,
        copyAudio: false,
        dryRun: false,
        log,
      });
      saved.push({ externalId: track.id, trackId: outcome.trackId, inserted: outcome.inserted });
    } catch (error) {
      log(`трек ${track.id}: не сохранён (${error instanceof Error ? error.message : 'ошибка'})`);
    }
  }
  return saved;
}

interface SaveContext {
  track: JamendoTrack;
  license: { code: string; url: string };
  requestedSlug: string | null;
  sequelize: Sequelize;
  storage: Storage | null;
  fetchImpl: typeof fetch;
  copyAudio: boolean;
  dryRun: boolean;
  log: (message: string) => void;
}

interface SaveOutcome {
  inserted: boolean;
  trackId: number;
  audioCopied: boolean;
  coverCopied: boolean;
  thumbCopied: boolean;
}

async function saveTrack(ctx: SaveContext): Promise<SaveOutcome> {
  const { track, sequelize, storage, dryRun } = ctx;
  const albumExternalId = track.albumId || `s${track.id}`;

  if (dryRun) {
    const rows = await sequelize.query<{ id: number }>(
      `SELECT id FROM tracks WHERE source = 'jamendo' AND external_id = :id`,
      { replacements: { id: track.id }, type: QueryTypes.SELECT },
    );
    return {
      inserted: rows.length === 0,
      trackId: rows[0]?.id ?? 0,
      audioCopied: false,
      coverCopied: false,
      thumbCopied: false,
    };
  }

  // 1. файлы (сеть) - до транзакции в БД, чтобы не держать её открытой
  let audioKey: string | null = null;
  let audioCopied = false;
  const audioObjectKey = `jamendo/${track.id}.mp3`;
  if (ctx.copyAudio && storage) {
    if (await storage.exists(BUCKETS.audio, audioObjectKey)) {
      audioKey = audioObjectKey;
    } else if (track.audioDownloadAllowed && isHttpUrl(track.audioDownload)) {
      try {
        await downloadToStorage({
          fetchImpl: ctx.fetchImpl,
          storage,
          url: track.audioDownload,
          bucket: BUCKETS.audio,
          keyFor: (type) =>
            type.startsWith('audio/') || type === 'application/octet-stream'
              ? audioObjectKey
              : null,
          maxBytes: MAX_AUDIO_BYTES,
        });
        audioKey = audioObjectKey;
        audioCopied = true;
      } catch (error) {
        // не получилось скачать: остаёмся на внешней ссылке, трек не теряем
        await storage.delete(BUCKETS.audio, audioObjectKey).catch(() => undefined);
        ctx.log(
          `трек ${track.id}: аудио не скопировано (${error instanceof Error ? error.message : 'ошибка'}), остаётся внешняя ссылка`,
        );
      }
    } else {
      ctx.log(`трек ${track.id}: автор запретил скачивание, остаётся внешняя ссылка`);
    }
  }

  let coverKey: string | null = null;
  let coverCopied = false;
  let thumbKey: string | null = null;
  let thumbCopied = false;
  if (storage && isHttpUrl(track.image)) {
    const existing = await sequelize.query<{
      cover_key: string | null;
      cover_thumb_key: string | null;
    }>(
      `SELECT cover_key, cover_thumb_key FROM albums WHERE source = 'jamendo' AND external_id = :id`,
      { replacements: { id: albumExternalId }, type: QueryTypes.SELECT },
    );
    const existingKey = existing[0]?.cover_key ?? null;
    const existingThumb = existing[0]?.cover_thumb_key ?? null;
    if (existingThumb && (await storage.exists(BUCKETS.covers, existingThumb))) {
      thumbKey = existingThumb;
    }
    if (existingKey && (await storage.exists(BUCKETS.covers, existingKey))) {
      coverKey = existingKey;
    } else {
      try {
        const downloaded = await downloadToStorage({
          fetchImpl: ctx.fetchImpl,
          storage,
          url: track.image,
          bucket: BUCKETS.covers,
          keyFor: (type) => {
            const ext = COVER_EXTENSIONS[type];
            return ext ? `jamendo/${albumExternalId}.${ext}` : null;
          },
          maxBytes: MAX_COVER_BYTES,
        });
        coverKey = downloaded.key;
        coverCopied = true;
      } catch (error) {
        ctx.log(
          `трек ${track.id}: обложка не скопирована (${error instanceof Error ? error.message : 'ошибка'})`,
        );
      }
    }
    // превью: тот же URL с width=200; сбой не критичен (догонит backfill при старте)
    const thumbUrl = coverKey && !thumbKey ? thumbImageUrl(track.image) : null;
    if (thumbUrl) {
      try {
        const downloaded = await downloadToStorage({
          fetchImpl: ctx.fetchImpl,
          storage,
          url: thumbUrl,
          bucket: BUCKETS.covers,
          keyFor: (type) => {
            const ext = COVER_EXTENSIONS[type];
            return ext ? `jamendo/thumb/${albumExternalId}.${ext}` : null;
          },
          maxBytes: MAX_COVER_BYTES,
        });
        thumbKey = downloaded.key;
        thumbCopied = true;
      } catch (error) {
        ctx.log(
          `трек ${track.id}: превью обложки не скопировано (${error instanceof Error ? error.message : 'ошибка'})`,
        );
      }
    }
  }

  // 2. строки БД - одной транзакцией на трек
  const written = await sequelize.transaction((transaction) =>
    writeRows(ctx, transaction, { albumExternalId, audioKey, coverKey, thumbKey }),
  );
  return { ...written, audioCopied, coverCopied, thumbCopied };
}

async function writeRows(
  ctx: SaveContext,
  transaction: Transaction,
  files: {
    albumExternalId: string;
    audioKey: string | null;
    coverKey: string | null;
    thumbKey: string | null;
  },
): Promise<{ inserted: boolean; trackId: number }> {
  const { track, sequelize } = ctx;
  const query = <T extends object>(sql: string, replacements: Record<string, unknown>) =>
    sequelize.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });

  // артист
  const existingArtist = await query<{ id: number }>(
    `SELECT id FROM artists WHERE source = 'jamendo' AND external_id = :externalId`,
    { externalId: track.artistId },
  );
  let artistId: number;
  if (existingArtist[0]) {
    artistId = existingArtist[0].id;
    await sequelize.query(
      // deleted_at не трогаем: мягко удалённый (модерацией) артист остаётся удалённым
      `UPDATE artists SET name = :name, updated_at = now() WHERE id = :id`,
      { replacements: { name: track.artistName.slice(0, 255), id: artistId }, transaction },
    );
  } else {
    let slug = slugify(track.artistIdStr || track.artistName) || `artist-${track.artistId}`;
    const taken = await query(`SELECT 1 FROM artists WHERE slug = :slug`, { slug });
    if (taken.length > 0) slug = `${slug}-${track.artistId}`.slice(0, 255);
    const [row] = await query<{ id: number }>(
      `INSERT INTO artists (name, slug, source, external_id, created_at, updated_at)
       VALUES (:name, :slug, 'jamendo', :externalId, now(), now())
       RETURNING id`,
      { name: track.artistName.slice(0, 255), slug, externalId: track.artistId },
    );
    artistId = row!.id;
  }

  // альбом (для синглов - отдельный альбом-сингл, чтобы у трека была обложка)
  const isSingle = !track.albumId;
  // невозможная дата (0000-00-00, 2020-02-30) не должна ронять трек: сохраняем null
  let releaseDate = track.releaseDate;
  if (releaseDate !== null && !isValidCalendarDate(releaseDate)) {
    ctx.log(
      `трек ${track.id}: предупреждение, некорректная дата выпуска «${releaseDate}» заменена на null`,
    );
    releaseDate = null;
  }
  const [albumRow] = await query<{ id: number }>(
    `INSERT INTO albums (artist_id, title, cover_key, cover_thumb_key, release_date, type, source, external_id, created_at, updated_at)
     VALUES (:artistId, :title, :coverKey, :thumbKey, :releaseDate, :type, 'jamendo', :externalId, now(), now())
     ON CONFLICT (source, external_id) DO UPDATE
       SET artist_id = EXCLUDED.artist_id, title = EXCLUDED.title,
           cover_key = COALESCE(EXCLUDED.cover_key, albums.cover_key),
           cover_thumb_key = COALESCE(EXCLUDED.cover_thumb_key, albums.cover_thumb_key),
           release_date = COALESCE(EXCLUDED.release_date, albums.release_date),
           updated_at = now()
     RETURNING id`,
    {
      artistId,
      title: (isSingle ? track.name : track.albumName || track.name).slice(0, 255),
      coverKey: files.coverKey,
      thumbKey: files.thumbKey,
      releaseDate,
      type: isSingle ? 'single' : 'album',
      externalId: files.albumExternalId,
    },
  );
  const albumId = albumRow!.id;

  // трек: статус, published_at и play_count существующих записей не трогаем
  const [trackRow] = await query<{ id: number; inserted: boolean }>(
    `INSERT INTO tracks (album_id, title, duration_sec, track_number, audio_key, audio_url, status, source,
                         external_id, license, attribution, play_count, published_at, created_at, updated_at)
     VALUES (:albumId, :title, :durationSec, :trackNumber, :audioKey, :audioUrl, 'published', 'jamendo',
             :externalId, :license, :attribution, 0, now(), now(), now())
     ON CONFLICT (source, external_id) DO UPDATE
       SET album_id = EXCLUDED.album_id, title = EXCLUDED.title, duration_sec = EXCLUDED.duration_sec,
           track_number = EXCLUDED.track_number,
           audio_key = COALESCE(EXCLUDED.audio_key, tracks.audio_key),
           audio_url = EXCLUDED.audio_url,
           license = EXCLUDED.license, attribution = EXCLUDED.attribution, updated_at = now()
     RETURNING id, (xmax = 0) AS inserted`,
    {
      albumId,
      title: track.name.slice(0, 255),
      durationSec: track.duration,
      trackNumber: track.position,
      audioKey: files.audioKey,
      audioUrl: track.audio.slice(0, 1000),
      externalId: track.id,
      license: ctx.license.code,
      attribution: buildAttribution(track, ctx.license),
    },
  );
  const trackId = trackRow!.id;

  await sequelize.query(
    `INSERT INTO track_artists (track_id, artist_id, role, created_at)
     VALUES (:trackId, :artistId, 'main', now()) ON CONFLICT DO NOTHING`,
    { replacements: { trackId, artistId }, transaction },
  );

  // текст песни (include=lyrics) - plain, source 'jamendo'; ручной/демо-текст не затирается
  if (track.lyrics !== '' && Buffer.byteLength(track.lyrics) <= LYRICS_MAX_BYTES) {
    await sequelize.query(
      `INSERT INTO track_lyrics (track_id, format, raw, source, language, created_at, updated_at)
       VALUES (:trackId, 'plain', :raw, 'jamendo', :language, now(), now())
       ON CONFLICT (track_id) DO UPDATE
         SET raw = EXCLUDED.raw, language = EXCLUDED.language, updated_at = now()
       WHERE track_lyrics.source = 'jamendo'`,
      {
        replacements: { trackId, raw: track.lyrics, language: track.lyricsLang || null },
        transaction,
      },
    );
  }

  // жанры: из musicinfo + запрошенный тег; не более трёх на трек
  const mapped = [
    ...(ctx.requestedSlug ? [ctx.requestedSlug] : []),
    ...track.genres.map(mapGenreTag),
  ].filter((slug): slug is string => slug !== null && MAIN_GENRES.has(slug));
  // ни один тег не подошёл (и жанр не запрошен): ближайший основной жанр по умолчанию
  const slugs = [...new Set(mapped.length > 0 ? mapped : ['pop'])].slice(0, MAX_GENRES_PER_TRACK);
  for (const slug of slugs) {
    const genreId = await ensureGenre(ctx, transaction, slug);
    await sequelize.query(
      `INSERT INTO track_genres (track_id, genre_id, created_at)
       VALUES (:trackId, :genreId, now()) ON CONFLICT DO NOTHING`,
      { replacements: { trackId, genreId }, transaction },
    );
  }

  return { inserted: trackRow!.inserted, trackId };
}

/** Находит жанр по slug или создаёт новый (имя - из slug; при конфликте имён добавляется slug). */
export async function ensureGenre(
  ctx: { sequelize: Sequelize },
  transaction: Transaction,
  slug: string,
): Promise<number> {
  const find = async () => {
    const rows = await ctx.sequelize.query<{ id: number }>(
      `SELECT id FROM genres WHERE slug = :slug`,
      {
        replacements: { slug },
        type: QueryTypes.SELECT,
        transaction,
      },
    );
    return rows[0]?.id;
  };
  const insert = (name: string) =>
    ctx.sequelize.query(
      `INSERT INTO genres (name, slug, created_at, updated_at)
       VALUES (:name, :slug, now(), now()) ON CONFLICT DO NOTHING`,
      { replacements: { name: name.slice(0, 100), slug }, transaction },
    );

  const existing = await find();
  if (existing !== undefined) return existing;
  const name = genreNameRu(slug, capitalize(slug.replace(/-/g, ' ')));
  await insert(name);
  const created = (await find()) ?? (await insert(`${name} (${slug})`), await find());
  if (created === undefined) throw new Error(`Не удалось создать жанр ${slug}`);
  return created;
}
