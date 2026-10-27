import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LISTEN_SOURCES } from '@volna/shared';
import { fail, mockFetch, ok, setAuthed } from '../test/helpers';
import { postListen, toListenSource } from './listen';

beforeEach(() => setAuthed('tok'));
afterEach(() => vi.unstubAllGlobals());

describe('toListenSource', () => {
  it('значения, известные серверу, уходят как есть', () => {
    for (const c of ['wave', 'playlist', 'album', 'search'] as const) {
      expect(toListenSource(c)).toBe(c);
    }
  });

  it('каждое из 9 значений LISTEN_SOURCES уходит как есть', () => {
    expect(LISTEN_SOURCES).toHaveLength(9);
    for (const c of LISTEN_SOURCES) {
      expect(toListenSource(c)).toBe(c);
    }
  });
});

describe('postListen', () => {
  it('POST /tracks/:id/listen с Bearer и целым числом секунд', async () => {
    const api = mockFetch({
      'POST /api/tracks/9/listen': () => ok({ recorded: true, counted: true }),
    });
    await postListen(9, 31.7, 'album');
    expect(api.calls[0]?.body).toEqual({ secondsPlayed: 31, source: 'album' });
    expect(api.calls[0]?.headers.get('Authorization')).toBe('Bearer tok');
  });

  it('защита от накрутки (200 recorded:false) и ошибки сервера не бросают исключений и не ретраятся', async () => {
    const api = mockFetch({
      'POST /api/tracks/1/listen': () => ok({ recorded: false, counted: false }),
      'POST /api/tracks/2/listen': () => fail(500, 'INTERNAL', 'Сбой'),
      'POST /api/tracks/3/listen': () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await expect(postListen(1, 40, 'home')).resolves.toBeUndefined();
    await expect(postListen(2, 40, 'home')).resolves.toBeUndefined();
    await expect(postListen(3, 40, 'home')).resolves.toBeUndefined();
    expect(api.calls).toHaveLength(3);
  });
});
