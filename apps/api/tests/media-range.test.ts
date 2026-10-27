import { describe, expect, it } from 'vitest';
import { parseRange } from '../src/media/range.js';
import { redactUrl } from '../src/media/redact.js';

describe('parseRange', () => {
  const size = 1000;

  it('нет заголовка, чужая единица или несколько диапазонов - none', () => {
    expect(parseRange(undefined, size)).toEqual({ kind: 'none' });
    expect(parseRange('items=0-5', size)).toEqual({ kind: 'none' });
    expect(parseRange('bytes=0-1,5-6', size)).toEqual({ kind: 'none' });
  });

  it.each([
    ['bytes=0-0', 0, 0],
    ['bytes=0-1023', 0, 999],
    ['bytes=0-499', 0, 499],
    ['bytes=500-', 500, 999],
    ['bytes=-100', 900, 999],
    ['bytes=-5000', 0, 999],
    ['bytes=999-999', 999, 999],
    ['bytes=999-5000', 999, 999],
    ['  BYTES = 10-20 ', 10, 20],
  ])('%s -> %i..%i', (header, start, end) => {
    expect(parseRange(header, size)).toEqual({ kind: 'ok', range: { start, end } });
  });

  it.each([
    'bytes=1000-',
    'bytes=1000-1001',
    'bytes=5000-6000',
    'bytes=500-100',
    'bytes=-0',
    'bytes=-',
    'bytes=',
    'bytes=abc',
    'bytes=1-2-3',
    'bytes=-1-2',
    'bytes=99999999999999999999-',
  ])('%s -> 416', (header) => {
    expect(parseRange(header, size)).toEqual({ kind: 'unsatisfiable' });
  });

  it('пустой объект: любой диапазон невыполним', () => {
    expect(parseRange('bytes=0-0', 0)).toEqual({ kind: 'unsatisfiable' });
  });
});

describe('redactUrl', () => {
  it('скрывает token и подписи presigned URL', () => {
    expect(redactUrl('/api/tracks/1/stream?token=abc.def.ghi')).toBe(
      '/api/tracks/1/stream?token=[redacted]',
    );
    expect(redactUrl('/x?a=1&token=secret&b=2')).toBe('/x?a=1&token=[redacted]&b=2');
    expect(
      redactUrl(
        '/bucket/key?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIA%2F2026&X-Amz-Expires=60',
      ),
    ).toBe(
      '/bucket/key?X-Amz-Signature=[redacted]&X-Amz-Credential=[redacted]&X-Amz-Expires=[redacted]',
    );
    expect(redactUrl('/tracks?client_id=KEY123&limit=5')).toBe(
      '/tracks?client_id=[redacted]&limit=5',
    );
  });

  it('обычные URL не меняет', () => {
    expect(redactUrl('/api/tracks?page=2')).toBe('/api/tracks?page=2');
    expect(redactUrl(undefined)).toBeUndefined();
  });
});
