import request from 'supertest';
import { signAccessToken } from '../../src/lib/tokens.js';
import type { User } from '../../src/models/index.js';
import { createDbUser, makeApp } from './auth-helpers.js';

/** Пользователь в БД и его access-токен. */
export interface TestSession {
  user: User;
  token: string;
}

let counter = 0;

export async function makeSession(name?: string): Promise<TestSession> {
  const n = ++counter;
  const user = await createDbUser({
    email: `user${n}@example.com`,
    username: name ?? `user_${n}`,
    displayName: `Пользователь ${n}`,
  });
  return { user, token: await signAccessToken(user.id, user.role) };
}

export type App = ReturnType<typeof makeApp>;

/** Мини-клиент: запросы от имени сессии. */
export function client(app: App, session?: TestSession) {
  const withAuth = (req: request.Test) =>
    session ? req.set('Authorization', `Bearer ${session.token}`) : req;
  return {
    get: (url: string) => withAuth(request(app).get(url)),
    put: (url: string) => withAuth(request(app).put(url)),
    post: (url: string) => withAuth(request(app).post(url)),
    patch: (url: string) => withAuth(request(app).patch(url)),
    delete: (url: string) => withAuth(request(app).delete(url)),
  };
}
