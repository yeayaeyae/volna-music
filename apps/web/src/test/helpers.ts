import type { AuthResponse, PublicUser } from '@volna/shared';
import { vi } from 'vitest';
import { useAuthStore } from '../auth/authStore';

export const testUser: PublicUser = {
  id: 1,
  email: 'anna@example.com',
  username: 'anna',
  displayName: 'Аня Иванова',
  avatarUrl: null,
  role: 'listener',
  hasPassword: true,
  yandexLinked: false,
  createdAt: '2026-10-23T10:00:00.000Z',
};

export function authResponse(accessToken = 'token-1', user: PublicUser = testUser): AuthResponse {
  return { accessToken, user };
}

export function ok(data: unknown, meta?: unknown, status = 200): Response {
  return new Response(JSON.stringify(meta === undefined ? { data } : { data, meta }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function fail(
  status: number,
  code: string,
  message = 'Ошибка',
  extra: { details?: unknown; headers?: Record<string, string> } = {},
): Response {
  return new Response(
    JSON.stringify({
      error: { code, message, ...(extra.details !== undefined ? { details: extra.details } : {}) },
    }),
    { status, headers: { 'Content-Type': 'application/json', ...extra.headers } },
  );
}

export interface RecordedCall {
  method: string;
  path: string;
  headers: Headers;
  body: unknown;
}

type Handler = (call: RecordedCall) => Response | Promise<Response>;

/** Подменяет fetch: маршруты вида "POST /api/auth/login"; все вызовы записываются в calls. */
export function mockFetch(routes: Record<string, Handler>) {
  const calls: RecordedCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = String(input);
    const call: RecordedCall = {
      method,
      path,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const handler = routes[`${method} ${path}`];
    if (!handler) throw new Error(`Нет мока для ${method} ${path}`);
    return handler(call);
  });
  vi.stubGlobal('fetch', fn);
  return {
    calls,
    fn,
    count: (key: string) => calls.filter((c) => `${c.method} ${c.path}` === key).length,
  };
}

export function setGuest() {
  useAuthStore.setState({ status: 'guest', accessToken: null, user: null });
}

export function setAuthed(accessToken = 'token-1', user: PublicUser = testUser) {
  useAuthStore.setState({ status: 'authed', accessToken, user });
}

/** Простейший BroadcastChannel в памяти: сообщения идут другим экземплярам с тем же именем. */
export class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  private listeners = new Set<(e: MessageEvent) => void>();
  constructor(public readonly name: string) {
    FakeBroadcastChannel.instances.push(this);
  }
  postMessage(data: unknown) {
    for (const other of FakeBroadcastChannel.instances) {
      if (other === this || other.name !== this.name) continue;
      queueMicrotask(() => other.listeners.forEach((l) => l({ data } as MessageEvent)));
    }
  }
  addEventListener(_type: string, l: (e: MessageEvent) => void) {
    this.listeners.add(l);
  }
  removeEventListener(_type: string, l: (e: MessageEvent) => void) {
    this.listeners.delete(l);
  }
  close() {
    FakeBroadcastChannel.instances = FakeBroadcastChannel.instances.filter((i) => i !== this);
  }
}

/** Web Locks в памяти: блокировки выполняются по очереди; hold() имитирует блокировку другой вкладки. */
export function fakeLocks() {
  let chain: Promise<unknown> = Promise.resolve();
  const request = vi.fn(<T>(name: string, cb: (lock: unknown) => Promise<T>) => {
    const run = chain.then(() => cb({ name }));
    chain = run.catch(() => undefined);
    return run;
  });
  return {
    request,
    hold(until: Promise<unknown>) {
      chain = chain.then(() => until);
    },
  };
}

const YANDEX_PROBE = 'GET /api/auth/yandex/url';
const CONFIG_PROBE = 'GET /api/config';

/**
 * mockFetch для страниц входа: страница при открытии один раз смотрит GET /config и, если конфига
 * нет (старый сервер), проверяет GET /auth/yandex/url. По умолчанию конфига нет, а Яндекс «не настроен»
 * (503); сами проверки не попадают в `calls`. Если тест задал маршрут сам, всё записывается как обычно.
 */
export function mockAuthFetch(routes: Record<string, Handler>) {
  const explicit = YANDEX_PROBE in routes || CONFIG_PROBE in routes;
  const api = mockFetch({
    [CONFIG_PROBE]: () => fail(404, 'NOT_FOUND', 'Нет конфига'),
    [YANDEX_PROBE]: () => fail(503, 'YANDEX_NOT_CONFIGURED', 'Не настроено'),
    ...routes,
  });
  return {
    fn: api.fn,
    count: api.count,
    get calls() {
      return explicit
        ? api.calls
        : api.calls.filter((c) => ![YANDEX_PROBE, CONFIG_PROBE].includes(`${c.method} ${c.path}`));
    },
  };
}

// ---------- фикстуры каталога ----------
import type { AlbumDto, ArtistDto, GenreDto, TrackDto } from '@volna/shared';

export function makeTrackDto(id: number, over: Partial<TrackDto> = {}): TrackDto {
  return {
    id,
    title: `Трек ${id}`,
    durationSec: 100 + id,
    artists: [{ id: 1, name: 'Волна', slug: 'volna', role: 'main' }],
    album: { id: 4, title: 'Лето', coverUrl: '/media/covers/demo/4.svg' },
    genres: [{ slug: 'rock', name: 'Рок' }],
    coverUrl: '/media/covers/demo/4.svg',
    source: 'local',
    playCount: 0,
    streamUrl: `/api/tracks/${id}/stream`,
    ...over,
  };
}

export function makeAlbumDto(id: number, over: Partial<AlbumDto> = {}): AlbumDto {
  return {
    id,
    title: `Альбом ${id}`,
    coverUrl: null,
    releaseDate: '2025-06-01',
    type: 'album',
    trackCount: 3,
    artist: { id: 1, name: 'Волна', slug: 'volna' },
    ...over,
  };
}

export function makeArtistDto(id: number, over: Partial<ArtistDto> = {}): ArtistDto {
  return {
    id,
    name: `Артист ${id}`,
    slug: `artist-${id}`,
    bio: null,
    avatarUrl: null,
    trackCount: 5,
    ...over,
  };
}

export function makeGenreDto(id: number, over: Partial<GenreDto> = {}): GenreDto {
  return { id, slug: `genre-${id}`, name: `Жанр ${id}`, trackCount: 7, ...over };
}

// ---------- фикстуры библиотеки ----------
import type { HistoryItemDto, PlaylistDetailDto, PlaylistDto } from '@volna/shared';

export function makePlaylistDto(id: number, over: Partial<PlaylistDto> = {}): PlaylistDto {
  return {
    id,
    title: `Плейлист ${id}`,
    description: null,
    isPublic: false,
    coverUrl: null,
    trackCount: 0,
    owner: { id: testUser.id, username: 'anna', displayName: 'Аня', avatarUrl: null },
    createdAt: '2026-10-27T10:00:00.000Z',
    updatedAt: '2026-10-27T10:00:00.000Z',
    ...over,
  };
}

/** Плейлист с записями: entryId = 300 + порядковый номер, треки с переданными id. */
export function makePlaylistDetail(
  id: number,
  trackIds: number[],
  over: Partial<PlaylistDto> = {},
): PlaylistDetailDto {
  return {
    ...makePlaylistDto(id, { trackCount: trackIds.length, ...over }),
    tracks: trackIds.map((trackId, i) => ({
      id: 301 + i,
      addedAt: '2026-10-27T10:00:00.000Z',
      track: makeTrackDto(trackId),
    })),
  };
}

export function makeHistoryItem(
  id: number,
  trackId: number,
  over: Partial<HistoryItemDto> = {},
): HistoryItemDto {
  return {
    id,
    track: makeTrackDto(trackId),
    listenedAt: '2026-10-27T10:00:00.000Z',
    secondsPlayed: 100,
    source: 'home',
    repeatCount: 1,
    ...over,
  };
}
