import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, constants, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  InvalidStorageKeyError,
  StorageLimitError,
  StorageNotFoundError,
  assertValidBucket,
  assertValidKey,
  contentTypeFromKey,
  type ByteRange,
  type PutOptions,
  type Storage,
  type StorageBody,
  type StorageObjectInfo,
  type StorageReadResult,
} from './storage-types.js';

/**
 * Драйвер «local»: объекты лежат в `<root>/<bucket>/<key>`, Content-Type - в `<root>/.meta/<bucket>/<key>.json`,
 * временные файлы записи - в `<root>/.tmp`. Каталоги `.meta` и `.tmp` не могут совпасть с бакетом или ключом:
 * имена бакетов и сегменты ключей не начинаются с точки.
 */
export class LocalStorage implements Storage {
  readonly driver = 'local' as const;
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** Путь к файлу объекта. Бросает InvalidStorageKeyError при попытке выйти за пределы бакета. */
  resolveObjectPath(bucket: string, key: string): string {
    return this.resolveInside(path.join(this.root, bucket), key, bucket);
  }

  private resolveMetaPath(bucket: string, key: string): string {
    return `${this.resolveInside(path.join(this.root, '.meta', bucket), key, bucket)}.json`;
  }

  private resolveInside(base: string, key: string, bucket: string): string {
    assertValidBucket(bucket);
    assertValidKey(key);
    const resolved = path.resolve(base, ...key.split('/'));
    // страховка поверх проверки сегментов: итоговый путь обязан остаться внутри бакета
    if (!resolved.startsWith(base + path.sep)) {
      throw new InvalidStorageKeyError('Ключ выходит за пределы бакета');
    }
    return resolved;
  }

  async init(buckets: string[]): Promise<void> {
    for (const bucket of buckets) {
      assertValidBucket(bucket);
      await mkdir(path.join(this.root, bucket), { recursive: true });
    }
  }

  async put(
    bucket: string,
    key: string,
    body: StorageBody,
    contentType: string,
    options: PutOptions = {},
  ): Promise<{ size: number }> {
    const file = this.resolveObjectPath(bucket, key);
    const metaFile = this.resolveMetaPath(bucket, key);
    const tmpDir = path.join(this.root, '.tmp');
    await mkdir(tmpDir, { recursive: true });
    await mkdir(path.dirname(file), { recursive: true });
    await mkdir(path.dirname(metaFile), { recursive: true });

    const tmp = path.join(tmpDir, randomBytes(12).toString('hex'));
    let size = 0;
    try {
      if (body instanceof Readable) {
        const counter = new Transform({
          transform(chunk: Buffer, _enc, callback) {
            size += chunk.length;
            if (options.maxBytes !== undefined && size > options.maxBytes) {
              callback(new StorageLimitError(options.maxBytes));
              return;
            }
            callback(null, chunk);
          },
        });
        await pipeline(body, counter, createWriteStream(tmp));
      } else {
        const data = typeof body === 'string' ? Buffer.from(body) : body;
        if (options.maxBytes !== undefined && data.length > options.maxBytes) {
          throw new StorageLimitError(options.maxBytes);
        }
        await writeFile(tmp, data);
        size = data.length;
      }
      await writeFile(metaFile, JSON.stringify({ contentType }));
      await rename(tmp, file);
      return { size };
    } finally {
      await rm(tmp, { force: true }).catch(() => undefined);
    }
  }

  async head(bucket: string, key: string): Promise<StorageObjectInfo | null> {
    const file = this.resolveObjectPath(bucket, key);
    let st;
    try {
      st = await stat(file);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    if (!st.isFile()) return null;
    return {
      size: st.size,
      contentType: await this.readContentType(bucket, key),
      // сильный ETag: меняется при любой перезаписи (размер + время изменения)
      etag: `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`,
      lastModified: st.mtime,
    };
  }

  async get(bucket: string, key: string, range?: ByteRange): Promise<StorageReadResult> {
    const info = await this.head(bucket, key);
    if (!info) throw new StorageNotFoundError(bucket, key);
    const file = this.resolveObjectPath(bucket, key);

    if (!range) {
      return { ...info, stream: createReadStream(file), range: null, contentLength: info.size };
    }
    const end = Math.min(range.end, info.size - 1);
    if (!Number.isInteger(range.start) || range.start < 0 || range.start > end) {
      throw new RangeError('Диапазон вне объекта');
    }
    return {
      ...info,
      stream: createReadStream(file, { start: range.start, end }),
      range: { start: range.start, end },
      contentLength: end - range.start + 1,
    };
  }

  async exists(bucket: string, key: string): Promise<boolean> {
    return (await this.head(bucket, key)) !== null;
  }

  async delete(bucket: string, key: string): Promise<void> {
    await rm(this.resolveObjectPath(bucket, key), { force: true });
    await rm(this.resolveMetaPath(bucket, key), { force: true });
  }

  async check(): Promise<boolean> {
    try {
      await mkdir(this.root, { recursive: true });
      await access(this.root, constants.R_OK | constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  private async readContentType(bucket: string, key: string): Promise<string> {
    try {
      const meta: unknown = JSON.parse(await readFile(this.resolveMetaPath(bucket, key), 'utf8'));
      const type = (meta as { contentType?: unknown }).contentType;
      if (typeof type === 'string' && type.length > 0) return type;
    } catch {
      // метаданных нет или они повреждены - определим тип по расширению
    }
    return contentTypeFromKey(key);
  }
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}
