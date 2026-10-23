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
