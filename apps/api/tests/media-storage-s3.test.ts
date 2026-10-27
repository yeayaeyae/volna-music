import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { env } from '../src/config/env.js';
import { S3Storage } from '../src/media/storage-s3.js';
import {
  InvalidStorageKeyError,
  StorageLimitError,
  StorageNotFoundError,
} from '../src/media/storage-types.js';

/** S3Client с подменённым send: сеть и MinIO не нужны. */
function fakeClient(handler: (command: unknown) => unknown) {
  const send = vi.fn(async (command: unknown) => handler(command));
  return { client: { send } as unknown as S3Client, send };
}

const notFound = () =>
  Object.assign(new Error('nope'), { name: 'NotFound', $metadata: { httpStatusCode: 404 } });

describe('S3Storage (драйвер s3, клиент подменён)', () => {
  it('put: буфер уходит одним PutObject с типом содержимого', async () => {
    const { client, send } = fakeClient(() => ({}));
    const storage = new S3Storage(client);
    const result = await storage.put('audio', 'demo/t1.mp3', Buffer.from('abc'), 'audio/mpeg');
    expect(result.size).toBe(3);
    const command = send.mock.calls[0]![0] as PutObjectCommand;
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: 'audio',
      Key: 'demo/t1.mp3',
      ContentType: 'audio/mpeg',
    });
  });

  it('put: лимит размера действует и для буфера, и для потока', async () => {
    const { client } = fakeClient(() => ({}));
    const storage = new S3Storage(client);
    await expect(
      storage.put('audio', 'k.bin', Buffer.alloc(11), 'x/y', { maxBytes: 10 }),
    ).rejects.toThrow(StorageLimitError);
    await expect(
      storage.put('audio', 'k.bin', Readable.from([Buffer.alloc(8), Buffer.alloc(8)]), 'x/y', {
        maxBytes: 10,
      }),
    ).rejects.toThrow(StorageLimitError);
  });

  it('put: небезопасные ключи не доходят до S3', async () => {
    const { client, send } = fakeClient(() => ({}));
    const storage = new S3Storage(client);
    await expect(storage.put('audio', '../x', 'a', 'x/y')).rejects.toThrow(InvalidStorageKeyError);
    await expect(storage.get('Bad Bucket', 'k.mp3')).rejects.toThrow(InvalidStorageKeyError);
    expect(send).not.toHaveBeenCalled();
  });

  it('get с диапазоном: заголовок Range, полный размер из Content-Range', async () => {
    const { client, send } = fakeClient(() => ({
      Body: Readable.from([Buffer.from('xyz')]),
      ContentLength: 3,
      ContentRange: 'bytes 10-12/5000',
      ContentType: 'audio/mpeg',
      ETag: '"abc"',
      LastModified: new Date('2026-10-01T00:00:00Z'),
    }));
    const storage = new S3Storage(client);
    const result = await storage.get('audio', 'k.mp3', { start: 10, end: 12 });
    expect((send.mock.calls[0]![0] as GetObjectCommand).input.Range).toBe('bytes=10-12');
    expect(result).toMatchObject({
      size: 5000,
      contentLength: 3,
      contentType: 'audio/mpeg',
      range: { start: 10, end: 12 },
      etag: '"abc"',
    });
  });

  it('get/head: отсутствие объекта -> StorageNotFoundError / null', async () => {
    const { client } = fakeClient(() => {
      throw notFound();
    });
    const storage = new S3Storage(client);
    await expect(storage.get('audio', 'none.mp3')).rejects.toThrow(StorageNotFoundError);
    expect(await storage.head('audio', 'none.mp3')).toBeNull();
    expect(await storage.exists('audio', 'none.mp3')).toBe(false);
  });

  it('head: метаданные объекта; прочие ошибки не маскируются под «нет файла»', async () => {
    const { client } = fakeClient((command) => {
      if (command instanceof HeadObjectCommand) {
        return {
          ContentLength: 42,
          ContentType: 'audio/mpeg',
          ETag: '"e"',
          LastModified: new Date(0),
        };
      }
      return {};
    });
    expect(await new S3Storage(client).head('audio', 'k.mp3')).toMatchObject({
      size: 42,
      contentType: 'audio/mpeg',
    });

    const broken = fakeClient(() => {
      throw Object.assign(new Error('denied'), {
        name: 'AccessDenied',
        $metadata: { httpStatusCode: 403 },
      });
    });
    await expect(new S3Storage(broken.client).head('audio', 'k.mp3')).rejects.toThrow('denied');
  });

  it('delete и check', async () => {
    const { client, send } = fakeClient(() => ({}));
    const storage = new S3Storage(client);
    await storage.delete('audio', 'k.mp3');
    expect(send.mock.calls[0]![0]).toBeInstanceOf(DeleteObjectCommand);
    expect(await storage.check()).toBe(true);
    expect(send.mock.calls[1]![0]).toBeInstanceOf(HeadBucketCommand);

    const down = fakeClient(() => {
      throw new Error('connect ECONNREFUSED');
    });
    expect(await new S3Storage(down.client).check()).toBe(false);
  });

  describe('presignGet', () => {
    const real = new S3Storage(); // реальный клиент: подпись вычисляется локально, сеть не нужна

    it('подписанная ссылка живёт не дольше часа', async () => {
      const url = new URL(await real.presignGet('audio', 'demo/t1.mp3', 99_999));
      expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
      expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
      expect(url.pathname).toBe('/audio/demo/t1.mp3');
    });

    it('TTL из конфигурации (по умолчанию 30 минут) и публичный адрес', async () => {
      const url = new URL(await real.presignGet('audio', 'demo/t1.mp3', env.S3_PRESIGN_TTL_SEC));
      expect(url.searchParams.get('X-Amz-Expires')).toBe(String(env.S3_PRESIGN_TTL_SEC));
      expect(url.origin).toBe(new URL(env.S3_PUBLIC_ENDPOINT).origin);
      expect(env.S3_PRESIGN_TTL_SEC).toBeLessThanOrEqual(3600);
    });

    it('минимальный TTL - 1 секунда', async () => {
      const url = new URL(await real.presignGet('audio', 'k.mp3', 0));
      expect(url.searchParams.get('X-Amz-Expires')).toBe('1');
    });

    it('небезопасный ключ отклоняется до подписи', async () => {
      await expect(real.presignGet('audio', '../secret', 60)).rejects.toThrow(
        InvalidStorageKeyError,
      );
    });
  });
});
