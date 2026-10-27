import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalStorage } from '../src/media/storage-local.js';
import {
  InvalidStorageKeyError,
  StorageLimitError,
  StorageNotFoundError,
} from '../src/media/storage-types.js';

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks);
}

describe('LocalStorage', () => {
  let root: string;
  let storage: LocalStorage;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'volna-local-storage-'));
    storage = new LocalStorage(root);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('put/get: буфер, строка и поток; тип и размер сохраняются', async () => {
    await storage.put('audio', 'a/one.mp3', Buffer.from('hello'), 'audio/mpeg');
    await storage.put('covers', 'cover.svg', '<svg/>', 'image/svg+xml');
    const put = await storage.put(
      'audio',
      'b/two.mp3',
      Readable.from([Buffer.from('ab'), Buffer.from('cd')]),
      'audio/mpeg',
    );
    expect(put.size).toBe(4);

    const one = await storage.get('audio', 'a/one.mp3');
    expect(one).toMatchObject({
      size: 5,
      contentLength: 5,
      contentType: 'audio/mpeg',
      range: null,
    });
    expect((await readAll(one.stream)).toString()).toBe('hello');

    const cover = await storage.get('covers', 'cover.svg');
    expect(cover.contentType).toBe('image/svg+xml');
    expect((await readAll((await storage.get('audio', 'b/two.mp3')).stream)).toString()).toBe(
      'abcd',
    );
  });

  it('get с диапазоном отдаёт нужные байты, конец обрезается по размеру', async () => {
    await storage.put('audio', 'r.bin', Buffer.from('0123456789'), 'application/octet-stream');
    const part = await storage.get('audio', 'r.bin', { start: 2, end: 4 });
    expect(part).toMatchObject({ size: 10, contentLength: 3, range: { start: 2, end: 4 } });
    expect((await readAll(part.stream)).toString()).toBe('234');

    const tail = await storage.get('audio', 'r.bin', { start: 7, end: 999 });
    expect(tail.range).toEqual({ start: 7, end: 9 });
    expect((await readAll(tail.stream)).toString()).toBe('789');

    await expect(storage.get('audio', 'r.bin', { start: 10, end: 12 })).rejects.toThrow(RangeError);
  });

  it('head/exists/delete; удаление несуществующего - не ошибка', async () => {
    expect(await storage.head('audio', 'none.mp3')).toBeNull();
    expect(await storage.exists('audio', 'none.mp3')).toBe(false);
    await expect(storage.get('audio', 'none.mp3')).rejects.toThrow(StorageNotFoundError);

    await storage.put('audio', 'x.mp3', 'data', 'audio/mpeg');
    const info = await storage.head('audio', 'x.mp3');
    expect(info).toMatchObject({ size: 4, contentType: 'audio/mpeg' });
    expect(info?.etag).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
    expect(await storage.exists('audio', 'x.mp3')).toBe(true);

    await storage.delete('audio', 'x.mp3');
    expect(await storage.exists('audio', 'x.mp3')).toBe(false);
    await expect(storage.delete('audio', 'x.mp3')).resolves.toBeUndefined();
  });

  it('перезапись меняет содержимое и ETag, временных файлов не остаётся', async () => {
    await storage.put('audio', 'o.mp3', 'one', 'audio/mpeg');
    const first = await storage.head('audio', 'o.mp3');
    await storage.put('audio', 'o.mp3', 'three', 'audio/mpeg');
    const second = await storage.head('audio', 'o.mp3');
    expect(second?.size).toBe(5);
    expect(second?.etag).not.toBe(first?.etag);
    expect(await readdir(path.join(root, '.tmp'))).toEqual([]);
  });

  it('тип по расширению, если метаданных нет', async () => {
    await storage.put('audio', 'm.mp3', 'x', 'audio/mpeg');
    await rm(path.join(root, '.meta'), { recursive: true });
    expect((await storage.head('audio', 'm.mp3'))?.contentType).toBe('audio/mpeg');
  });

  it('лимит размера: потоковая запись прерывается, файл не остаётся', async () => {
    const big = Readable.from([Buffer.alloc(600), Buffer.alloc(600)]);
    await expect(storage.put('audio', 'big.bin', big, 'x/y', { maxBytes: 1000 })).rejects.toThrow(
      StorageLimitError,
    );
    expect(await storage.exists('audio', 'big.bin')).toBe(false);
    expect(await readdir(path.join(root, '.tmp'))).toEqual([]);
    await expect(
      storage.put('audio', 'big2.bin', Buffer.alloc(2000), 'x/y', { maxBytes: 1000 }),
    ).rejects.toThrow(StorageLimitError);
  });

  describe('защита от path traversal', () => {
    const badKeys = [
      '../outside.txt',
      'a/../../outside.txt',
      '/etc/passwd',
      'a//b.mp3',
      'a/./b.mp3',
      '..',
      '.hidden',
      'a/.hidden',
      'back\\slash.mp3',
      'c:evil.mp3',
      'a/b/',
      '',
      'nul\u0000.mp3',
      'пробел и кириллица.mp3',
      `${'a'.repeat(501)}`,
    ];

    it.each(badKeys)('ключ %j отклоняется', async (key) => {
      await expect(storage.put('audio', key, 'x', 'text/plain')).rejects.toThrow(
        InvalidStorageKeyError,
      );
      await expect(storage.get('audio', key)).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.head('audio', key)).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.delete('audio', key)).rejects.toThrow(InvalidStorageKeyError);
    });

    it.each(['..', '../x', 'A', 'a', 'audio/..', '.meta', '.tmp', 'a b'])(
      'имя бакета %j отклоняется',
      async (bucket) => {
        await expect(storage.put(bucket, 'k.mp3', 'x', 'text/plain')).rejects.toThrow(
          InvalidStorageKeyError,
        );
      },
    );

    it('попытка записи вне корня не создаёт файлов', async () => {
      const parent = path.dirname(root);
      const before = await readdir(parent);
      await storage.put('audio', '../escape.txt', 'x', 'text/plain').catch(() => undefined);
      expect(await readdir(parent)).toEqual(before);
    });

    it('resolveObjectPath всегда внутри бакета', () => {
      const resolved = storage.resolveObjectPath('audio', 'demo/t001.mp3');
      expect(resolved.startsWith(path.join(root, 'audio') + path.sep)).toBe(true);
    });
  });

  it('check: корень доступен на запись', async () => {
    expect(await storage.check()).toBe(true);
    const file = path.join(root, 'blocker');
    await writeFile(file, 'x');
    expect(await new LocalStorage(path.join(file, 'sub')).check()).toBe(false);
  });

  it('init создаёт каталоги бакетов', async () => {
    await storage.init(['audio', 'covers']);
    expect(await readdir(root)).toEqual(expect.arrayContaining(['audio', 'covers']));
  });
});
