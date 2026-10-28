import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBuffer } from 'music-metadata';
import { z } from 'zod';
import { transliterateCyrillic } from '../../lib/translit.js';
import { DEMO_LICENSE } from './catalog-data.js';
import type { DemoArtist } from './catalog-data.js';

/**
 * Личные треки владельца поверх демо-каталога. Файлы лежат в gitignored-папке `apps/api/.demo-extra/`
 * (или DEMO_EXTRA_DIR) вместе с `manifest.json` (формат - apps/api/demo-extra.example.json).
 * Метаданные (артист, название, жанр) берутся только из манифеста, теги ID3 не используются;
 * из файла читаются длительность и встроенная обложка. Обложка: поле `cover` манифеста (приоритет),
 * затем встроенная в файл, затем SVG-заглушка. Текстов песен у этих треков нет.
 */

export const DEFAULT_EXTRA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../.demo-extra',
);

const manifestSchema = z.array(
  z.object({
    file: z
      .string()
      .min(1)
      .refine((f) => path.basename(f) === f, 'file - имя файла без пути'),
    artist: z.string().trim().min(1).max(255),
    title: z.string().trim().min(1).max(255),
    genre: z.string().trim().min(1).max(100).default('hip-hop'),
    /** необязательная обложка: имя файла в той же папке (JPEG, PNG или WebP) */
    cover: z
      .string()
      .min(1)
      .refine((f) => path.basename(f) === f, 'cover - имя файла без пути')
      .optional(),
  }),
);

/** Обложка из файла в .demo-extra больше этого размера не берётся (защита от случайного большого файла). */
const MAX_COVER_BYTES = 10 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Определяет тип изображения по сигнатуре (расширение файла не доверяем). */
export function sniffImageType(bytes: Buffer): string | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return undefined;
}

interface CoverImage {
  bytes: Buffer;
  contentType: string;
}

/** Обложка из манифеста. При любой проблеме возвращает undefined и пишет заметку (тогда берётся запасной вариант). */
async function readManifestCover(
  dir: string,
  file: string,
  notes: string[],
): Promise<CoverImage | undefined> {
  const coverPath = path.join(dir, file);
  try {
    const info = await stat(coverPath);
    if (info.size > MAX_COVER_BYTES) {
      notes.push(`личные треки: обложка ${file} больше 10 МБ, не используется`);
      return undefined;
    }
    const bytes = await readFile(coverPath);
    const contentType = sniffImageType(bytes);
    if (!contentType) {
      notes.push(`личные треки: обложка ${file} не JPEG/PNG/WebP, не используется`);
      return undefined;
    }
    return { bytes, contentType };
  } catch {
    notes.push(`личные треки: обложка ${file} не найдена, не используется`);
    return undefined;
  }
}

function slugOf(text: string): string {
  const latin = transliterateCyrillic(text) ?? text;
  return latin
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const COVER_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface ExtraLoadResult {
  catalog: DemoArtist[];
  /** сообщение для лога, если шаг пропущен или часть файлов не найдена */
  notes: string[];
}

/** Читает манифест и файлы; без манифеста/файлов возвращает пустой каталог (шаг тихо пропускается). */
export async function loadExtraCatalog(dir = DEFAULT_EXTRA_DIR): Promise<ExtraLoadResult> {
  const notes: string[] = [];
  let manifestRaw: string;
  try {
    manifestRaw = await readFile(path.join(dir, 'manifest.json'), 'utf8');
  } catch {
    return {
      catalog: [],
      notes: [`личные треки: нет ${path.join(dir, 'manifest.json')}, пропуск`],
    };
  }
  let manifest: z.infer<typeof manifestSchema>;
  try {
    manifest = manifestSchema.parse(JSON.parse(manifestRaw));
  } catch (error) {
    return {
      catalog: [],
      notes: [
        `личные треки: манифест некорректен (${error instanceof Error ? error.message : error}), пропуск`,
      ],
    };
  }

  const artists = new Map<string, DemoArtist>();
  let index = 0;
  for (const entry of manifest) {
    const filePath = path.join(dir, entry.file);
    let info;
    try {
      info = await stat(filePath);
    } catch {
      notes.push(`личные треки: файл ${entry.file} не найден, пропуск`);
      continue;
    }
    const buffer = await readFile(filePath);
    let durationSec = 0;
    let embeddedCover: CoverImage | undefined;
    try {
      const meta = await parseBuffer(buffer, { mimeType: 'audio/mpeg' }, { duration: true });
      durationSec = Math.round(meta.format.duration ?? 0);
      const picture = meta.common.picture?.find((p) => COVER_EXT[p.format.toLowerCase()]);
      if (picture) {
        embeddedCover = {
          bytes: Buffer.from(picture.data),
          contentType: picture.format.toLowerCase(),
        };
      }
    } catch (error) {
      notes.push(
        `личные треки: ${entry.file} - не прочитаны метаданные (${error instanceof Error ? error.message : error})`,
      );
    }
    if (durationSec <= 0) {
      notes.push(`личные треки: ${entry.file} - нулевая длительность, пропуск`);
      continue;
    }

    index += 1;
    const artistSlug = slugOf(entry.artist) || `artist-${index}`;
    const trackSlug = slugOf(entry.title) || `track-${index}`;
    const albumSlug = `${artistSlug}-${trackSlug}`;
    const releaseDate = info.mtime.toISOString().slice(0, 10);
    // приоритет: обложка из манифеста, затем встроенная в файл; без обеих сид сгенерирует SVG
    const manifestCover = entry.cover
      ? await readManifestCover(dir, entry.cover, notes)
      : undefined;
    const cover = manifestCover ?? embeddedCover;

    let artist = artists.get(artistSlug);
    if (!artist) {
      artist = {
        externalId: `demo-x-r-${artistSlug}`,
        slug: artistSlug,
        name: entry.artist,
        bio: '',
        genres: [entry.genre],
        albums: [],
      };
      artists.set(artistSlug, artist);
    }
    const coverExt = cover ? COVER_EXT[cover.contentType]! : 'svg';
    artist.albums.push({
      externalId: `demo-x-a-${albumSlug}`,
      slug: albumSlug,
      title: entry.title,
      type: 'single',
      releaseDate,
      coverKey: `demo/x-${albumSlug}.${coverExt}`,
      hue: [...albumSlug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7),
      ...(cover ? { cover } : {}),
      tracks: [
        {
          externalId: `demo-x-t-${albumSlug}`,
          title: entry.title,
          trackNumber: 1,
          durationSec,
          audioKey: `demo/x-${albumSlug}.mp3`,
          license: DEMO_LICENSE,
          attribution: `${entry.artist} — ${entry.title}. Личный трек владельца, используется локально в демо-режиме.`,
          featArtistSlugs: [],
          genres: [entry.genre],
          playCount: 0,
          publishedAt: `${releaseDate}T${info.mtime.toISOString().slice(11, 19)}.000Z`,
          // spec нужен только синтезатору; для готового файла не используется
          spec: undefined as never,
          audioFile: filePath,
        },
      ],
    });
  }
  return { catalog: [...artists.values()], notes };
}
