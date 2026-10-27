import { Readable, Transform, pipeline } from 'node:stream';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';
import { s3 as defaultClient } from '../storage/s3.js';
import {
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

/** Максимальный TTL presigned URL: час (требование проекта). */
const MAX_PRESIGN_TTL_SEC = 3600;

/**
 * Драйвер «s3»: MinIO через @aws-sdk/client-s3. Потоковая запись идёт multipart-загрузкой
 * (@aws-sdk/lib-storage), файл целиком в память не читается.
 */
export class S3Storage implements Storage {
  readonly driver = 's3' as const;
  private publicClient?: S3Client;

  constructor(private readonly client: S3Client = defaultClient) {}

  async init(buckets: string[]): Promise<void> {
    for (const bucket of buckets) {
      assertValidBucket(bucket);
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch {
        await this.client.send(new CreateBucketCommand({ Bucket: bucket }));
      }
    }
  }

  async put(
    bucket: string,
    key: string,
    body: StorageBody,
    contentType: string,
    options: PutOptions = {},
  ): Promise<{ size: number }> {
    assertValidBucket(bucket);
    assertValidKey(key);

    if (!(body instanceof Readable)) {
      const data = typeof body === 'string' ? Buffer.from(body) : body;
      if (options.maxBytes !== undefined && data.length > options.maxBytes) {
        throw new StorageLimitError(options.maxBytes);
      }
      await this.client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ContentType: contentType }),
      );
      return { size: data.length };
    }

    let size = 0;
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
    // ошибка источника или превышение лимита уничтожают counter, и Upload прерывается
    const limited = pipeline(body, counter, (error) => {
      if (error) counter.destroy(error);
    });
    const upload = new Upload({
      client: this.client,
      params: { Bucket: bucket, Key: key, Body: limited, ContentType: contentType },
      queueSize: 2,
      partSize: 8 * 1024 * 1024,
      leavePartsOnError: false,
    });
    await upload.done();
    return { size };
  }

  async head(bucket: string, key: string): Promise<StorageObjectInfo | null> {
    assertValidBucket(bucket);
    assertValidKey(key);
    try {
      const out = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return {
        size: out.ContentLength ?? 0,
        contentType: out.ContentType ?? contentTypeFromKey(key),
        etag: out.ETag ?? '',
        lastModified: out.LastModified ?? new Date(0),
      };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async get(bucket: string, key: string, range?: ByteRange): Promise<StorageReadResult> {
    assertValidBucket(bucket);
    assertValidKey(key);
    try {
      const out = await this.client.send(
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          Range: range ? `bytes=${range.start}-${range.end}` : undefined,
        }),
      );
      if (!(out.Body instanceof Readable)) throw new Error('S3 вернул не Node.js поток');
      const contentLength = out.ContentLength ?? 0;
      // Content-Range: bytes 0-1023/4096 -> полный размер после слэша
      const total = Number(/\/(\d+)$/.exec(out.ContentRange ?? '')?.[1]);
      const size = range ? (Number.isFinite(total) ? total : contentLength) : contentLength;
      return {
        stream: out.Body,
        size,
        contentLength,
        contentType: out.ContentType ?? contentTypeFromKey(key),
        etag: out.ETag ?? '',
        lastModified: out.LastModified ?? new Date(0),
        range: range ? { start: range.start, end: range.start + contentLength - 1 } : null,
      };
    } catch (error) {
      if (isNotFound(error)) throw new StorageNotFoundError(bucket, key);
      throw error;
    }
  }

  async exists(bucket: string, key: string): Promise<boolean> {
    return (await this.head(bucket, key)) !== null;
  }

  async delete(bucket: string, key: string): Promise<void> {
    assertValidBucket(bucket);
    assertValidKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  /** Presigned GET, подписанный на публичный адрес MinIO (S3_PUBLIC_ENDPOINT). */
  async presignGet(bucket: string, key: string, ttlSec: number): Promise<string> {
    assertValidBucket(bucket);
    assertValidKey(key);
    const expiresIn = Math.min(Math.max(1, Math.floor(ttlSec)), MAX_PRESIGN_TTL_SEC);
    this.publicClient ??=
      env.S3_PUBLIC_ENDPOINT === env.S3_ENDPOINT
        ? this.client
        : new S3Client({
            endpoint: env.S3_PUBLIC_ENDPOINT,
            region: env.S3_REGION,
            credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
            forcePathStyle: true,
          });
    return getSignedUrl(this.publicClient, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn,
    });
  }

  async check(): Promise<boolean> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET_AUDIO }));
      return true;
    } catch {
      return false;
    }
  }
}

function isNotFound(error: unknown): boolean {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === 'NoSuchKey' || e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404;
}
