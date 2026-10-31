import request from 'supertest';
import type { Response } from 'supertest';
import { createApp, type AppOptions } from '../../src/app.js';
import { hashPassword } from '../../src/lib/password.js';
import { User } from '../../src/models/index.js';

export const PASSWORD = 'abcdef12';

/** Приложение с большими лимитами: обычные тесты не упираются в rate limit. */
export function makeApp(options: AppOptions = {}) {
  return createApp({
    rateLimit: {
      authMax: 10_000,
      refreshMax: 10_000,
      importMax: 10_000,
      windowMs: 60_000,
      ...options.rateLimit,
    },
    trustProxy: options.trustProxy,
  });
}

export type TestApp = ReturnType<typeof makeApp>;

/** Все Set-Cookie ответа. */
export function setCookies(res: Response): string[] {
  const raw = res.headers['set-cookie'] as string[] | string | undefined;
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

/** Строка Set-Cookie по имени или undefined. */
export function findSetCookie(res: Response, name: string): string | undefined {
  return setCookies(res).find((c) => c.startsWith(`${name}=`));
}

/** Значение cookie из Set-Cookie (пустая строка у очищающей cookie). */
export function cookieValue(res: Response, name: string): string | undefined {
  const line = findSetCookie(res, name);
  if (line === undefined) return undefined;
  return line.slice(name.length + 1).split(';')[0];
}

export function rtCookie(token: string): string {
  return `volna_rt=${token}`;
}

export interface TestUserOptions {
  email?: string;
  password?: string | null;
  username?: string;
  displayName?: string;
  role?: 'listener' | 'artist' | 'moderator' | 'admin';
  yandexId?: string | null;
  blocked?: boolean;
}

/** Создаёт пользователя напрямую в БД (без HTTP). */
export async function createDbUser(options: TestUserOptions = {}): Promise<User> {
  const password = options.password === undefined ? PASSWORD : options.password;
  return User.create({
    email: options.email ?? 'anna@example.com',
    passwordHash: password === null ? null : await hashPassword(password),
    yandexId: options.yandexId ?? null,
    displayName: options.displayName ?? 'Аня',
    username: options.username ?? 'anna',
    avatarUrl: null,
    role: options.role ?? 'listener',
    blockedAt: options.blocked ? new Date() : null,
  });
}

export function registerBody(overrides: Record<string, unknown> = {}) {
  return { email: 'anna@example.com', password: PASSWORD, displayName: 'Аня', ...overrides };
}

export function register(app: TestApp, overrides: Record<string, unknown> = {}) {
  return request(app).post('/api/auth/register').send(registerBody(overrides));
}

export function login(app: TestApp, email = 'anna@example.com', password = PASSWORD) {
  return request(app).post('/api/auth/login').send({ email, password });
}

/** Регистрация + разбор ответа: токен доступа и refresh из cookie. */
export async function registerAndGetSession(app: TestApp, overrides: Record<string, unknown> = {}) {
  const res = await register(app, overrides);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
  return {
    res,
    accessToken: res.body.data.accessToken as string,
    refreshToken: cookieValue(res, 'volna_rt') as string,
    user: res.body.data.user as { id: number; email: string | null; role: string },
  };
}

export function bearer(token: string): [string, string] {
  return ['Authorization', `Bearer ${token}`];
}
