import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail, mockFetch, ok, setAuthed, setGuest } from '../test/helpers';
import {
  STREAM_URL_SAFETY_MARGIN_MS,
  clearStreamUrlCache,
  getStreamUrl,
  invalidateStreamUrl,
  isStreamUrlFresh,
  setStreamUrlClock,
} from './streamUrl';

let t = 1_000_000_000_000;
const iso = (ms: number) => new Date(ms).toISOString();

function route(urls: string[], ttlMs = 30 * 60_000) {
  let n = 0;
  return () => ok({ url: urls[Math.min(n++, urls.length - 1)], expiresAt: iso(t + ttlMs) });
}

const user = {
  id: 1,
  username: 'a',
  displayName: 'A',
  email: null,
  avatarUrl: null,
  role: 'listener',
  hasPassword: true,
  yandexLinked: false,
  createdAt: '',
};

beforeEach(() => {
  t = 1_000_000_000_000;
  setStreamUrlClock(() => t);
  clearStreamUrlCache();
  setAuthed('tok');
});
afterEach(() => {
  vi.unstubAllGlobals();
  setStreamUrlClock(() => Date.now());
});

describe('getStreamUrl', () => {
  it('запрашивает stream-url с Bearer и кэширует ссылку до expiresAt - 60 с', async () => {
    const api = mockFetch({
      'GET /api/tracks/7/stream-url': route([
        '/api/tracks/7/stream?token=a',
        '/api/tracks/7/stream?token=b',
      ]),
    });

    expect(await getStreamUrl(7)).toBe('/api/tracks/7/stream?token=a');
    expect(api.calls[0]?.headers.get('Authorization')).toBe('Bearer tok');
    expect(isStreamUrlFresh(7)).toBe(true);

    // в пределах срока — из кэша, без запроса
    t += 30 * 60_000 - STREAM_URL_SAFETY_MARGIN_MS - 1000;
    expect(await getStreamUrl(7)).toBe('/api/tracks/7/stream?token=a');
    expect(api.count('GET /api/tracks/7/stream-url')).toBe(1);

    // за минуту до истечения ссылка уже считается просроченной
    t += 1001;
    expect(isStreamUrlFresh(7)).toBe(false);
    expect(await getStreamUrl(7)).toBe('/api/tracks/7/stream?token=b');
    expect(api.count('GET /api/tracks/7/stream-url')).toBe(2);
  });

  it('параллельные вызовы для одного трека делят один запрос; разные треки — разные', async () => {
    const api = mockFetch({
      'GET /api/tracks/1/stream-url': route(['/s/1']),
      'GET /api/tracks/2/stream-url': route(['/s/2']),
    });
    const urls = await Promise.all([getStreamUrl(1), getStreamUrl(1), getStreamUrl(2)]);
    expect(urls).toEqual(['/s/1', '/s/1', '/s/2']);
    expect(api.count('GET /api/tracks/1/stream-url')).toBe(1);
    expect(api.count('GET /api/tracks/2/stream-url')).toBe(1);
  });

  it('invalidateStreamUrl заставляет запросить новую ссылку', async () => {
    const api = mockFetch({ 'GET /api/tracks/3/stream-url': route(['/s/a', '/s/b']) });
    await getStreamUrl(3);
    invalidateStreamUrl(3);
    expect(await getStreamUrl(3)).toBe('/s/b');
    expect(api.count('GET /api/tracks/3/stream-url')).toBe(2);
  });

  it('ссылка без разбираемого expiresAt не кэшируется', async () => {
    const api = mockFetch({
      'GET /api/tracks/4/stream-url': () => ok({ url: '/s/x', expiresAt: 'скоро' }),
    });
    await getStreamUrl(4);
    await getStreamUrl(4);
    expect(api.count('GET /api/tracks/4/stream-url')).toBe(2);
  });

  it('просроченный access: запрос идёт через apiFetch с автоматическим refresh', async () => {
    setAuthed('old');
    const api = mockFetch({
      'GET /api/tracks/5/stream-url': (c) =>
        c.headers.get('Authorization') === 'Bearer fresh'
          ? ok({ url: '/s/5', expiresAt: iso(t + 1_800_000) })
          : fail(401, 'UNAUTHORIZED'),
      'POST /api/auth/refresh': () => ok({ accessToken: 'fresh', user }),
    });
    expect(await getStreamUrl(5)).toBe('/s/5');
    expect(api.count('POST /api/auth/refresh')).toBe(1);
  });

  it('401 для гостя пробрасывается ошибкой и ничего не кэширует', async () => {
    setGuest();
    mockFetch({ 'GET /api/tracks/6/stream-url': () => fail(401, 'UNAUTHORIZED', 'Нужен вход') });
    await expect(getStreamUrl(6)).rejects.toMatchObject({ status: 401 });
    expect(isStreamUrlFresh(6)).toBe(false);
  });

  it('при выходе кэш очищается', async () => {
    mockFetch({ 'GET /api/tracks/8/stream-url': route(['/s/8']) });
    await getStreamUrl(8);
    expect(isStreamUrlFresh(8)).toBe(true);
    setGuest();
    expect(isStreamUrlFresh(8)).toBe(false);
  });
});
