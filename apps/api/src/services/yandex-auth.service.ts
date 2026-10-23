import { randomUUID } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { UniqueConstraintError } from 'sequelize';
import type { YandexCallbackInput } from '@volna/shared';
import { env } from '../config/env.js';
import { sequelize } from '../db/sequelize.js';
import { OAUTH_STATE_TTL_SEC } from '../lib/auth-constants.js';
import { HttpError } from '../middleware/errors.js';
import { User } from '../models/index.js';
import {
  exchangeCodeForToken,
  fetchYandexProfile,
  YANDEX_AUTHORIZE_URL,
  type YandexProfile,
} from '../integrations/yandex.js';
import {
  accountBlocked,
  issueSession,
  revokeAllSessions,
  type ClientMeta,
  type SessionResult,
} from './session.service.js';
import { createUser, findUserByEmail, findUserByYandexId } from './user.service.js';

const YANDEX_SCOPE = 'login:email login:info login:avatar';
const STATE_PURPOSE = 'yandex_oauth_state';

const invalidState = () =>
  new HttpError(400, 'INVALID_STATE', 'Сессия входа через Яндекс устарела, попробуйте снова');

// state подписывается отдельным секретом (не секретом access-токенов)
const stateKey = () => new TextEncoder().encode(env.JWT_REFRESH_SECRET);

// Одноразовость state: jti использованных state хранятся до истечения срока (один инстанс API)
const usedStates = new Map<string, number>();

function rememberUsedState(jti: string, expiresAtMs: number): void {
  const now = Date.now();
  for (const [key, expiry] of usedStates) {
    if (expiry <= now) usedStates.delete(key);
  }
  usedStates.set(jti, expiresAtMs);
}

function assertConfigured(): void {
  if (!env.YANDEX_CLIENT_ID || !env.YANDEX_CLIENT_SECRET) {
    throw new HttpError(
      503,
      'YANDEX_NOT_CONFIGURED',
      'Вход через Яндекс не настроен на сервере, войдите по email',
    );
  }
}

/** Формирует ссылку на авторизацию в Яндексе и подписанный одноразовый state (TTL 10 мин). */
export async function createYandexAuthUrl(): Promise<{ url: string; state: string }> {
  if (!env.YANDEX_CLIENT_ID) {
    throw new HttpError(
      503,
      'YANDEX_NOT_CONFIGURED',
      'Вход через Яндекс не настроен на сервере, войдите по email',
    );
  }
  const now = Math.floor(Date.now() / 1000);
  const state = await new SignJWT({ purpose: STATE_PURPOSE })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(randomUUID())
    .setIssuedAt(now)
    .setExpirationTime(now + OAUTH_STATE_TTL_SEC)
    .sign(stateKey());

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: env.YANDEX_CLIENT_ID,
    redirect_uri: env.YANDEX_REDIRECT_URI,
    scope: YANDEX_SCOPE,
    state,
  });
  return { url: `${YANDEX_AUTHORIZE_URL}?${params.toString()}`, state };
}

/** Проверяет подпись, TTL, привязку к cookie и одноразовость; помечает state использованным. */
async function consumeState(state: string, cookieState: string | undefined): Promise<void> {
  if (!cookieState || cookieState !== state) throw invalidState();
  let payload;
  try {
    ({ payload } = await jwtVerify(state, stateKey(), { algorithms: ['HS256'] }));
  } catch {
    throw invalidState();
  }
  if (payload.purpose !== STATE_PURPOSE || !payload.jti || !payload.exp) throw invalidState();
  if (usedStates.has(payload.jti)) throw invalidState();
  rememberUsedState(payload.jti, payload.exp * 1000);
}

// Профиль от Яндекса - недоверенные данные: id обязателен и должен влезать в yandex_id (64),
// остальное при некорректности/избыточной длине просто отбрасывается или обрезается.
const text = (max: number) =>
  z
    .string()
    .transform((v) => v.replaceAll('\u0000', '').slice(0, max))
    .nullable()
    .catch(null);

const profileSchema = z.object({
  id: z.string().min(1).max(64),
  login: text(100),
  defaultEmail: text(300),
  displayName: text(100),
  realName: text(100),
  // длинный avatar id не должен ломать вход: аватар просто не сохраняется
  defaultAvatarId: z.string().min(1).max(300).nullable().catch(null),
  isAvatarEmpty: z.boolean().catch(false),
});

function parseProfile(raw: YandexProfile): YandexProfile {
  const parsed = profileSchema.safeParse(raw);
  if (!parsed.success) {
    // профиль без пригодного идентификатора - вход невозможен; 4xx, а не 500
    throw new HttpError(
      400,
      'YANDEX_AUTH_FAILED',
      'Не удалось войти через Яндекс, попробуйте снова',
    );
  }
  return parsed.data;
}

function profileEmail(profile: YandexProfile): string | null {
  const email = profile.defaultEmail?.trim().toLowerCase();
  return email && email.length <= 254 ? email : null;
}

function profileDisplayName(profile: YandexProfile): string {
  const name = (profile.realName ?? profile.displayName ?? profile.login ?? '').trim();
  return name.slice(0, 50) || 'Пользователь Яндекса';
}

function profileAvatar(profile: YandexProfile): string | null {
  if (profile.isAvatarEmpty || !profile.defaultAvatarId) return null;
  const id = profile.defaultAvatarId.split('/').map(encodeURIComponent).join('/');
  const url = `https://avatars.yandex.net/get-yapic/${id}/islands-200`;
  return url.length <= 500 ? url : null; // колонка avatar_url - VARCHAR(500)
}

/** Сопоставление по USER_STORIES US-05: yandex_id -> email -> новый пользователь. */
async function resolveUser(profile: YandexProfile): Promise<User> {
  // 1. уже привязанный Яндекс ID: данные профиля не перезаписываем
  const byYandexId = await findUserByYandexId(profile.id);
  if (byYandexId) return byYandexId;

  // 2. привязка к существующему аккаунту по email
  const email = profileEmail(profile);
  if (email) {
    const byEmail = await findUserByEmail(email);
    if (byEmail) {
      // подтверждения email нет: сбрасываем пароль и отзываем сессии (решение владельца, TZ 7.1).
      // Строка блокируется (SELECT ... FOR UPDATE) и состояние перечитывается под блокировкой:
      // при гонке двух привязок к одному email второй увидит чужой yandex_id и получит 409.
      return sequelize.transaction(async (transaction) => {
        const locked = await User.scope('withPassword').findByPk(byEmail.id, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!locked) throw new HttpError(401, 'UNAUTHORIZED', 'Требуется авторизация');
        if (locked.yandexId === profile.id) return locked; // тот же Яндекс-аккаунт уже привязан
        if (locked.yandexId !== null) {
          throw new HttpError(
            409,
            'ACCOUNT_CONFLICT',
            'Этот email привязан к другому аккаунту Яндекса',
          );
        }
        if (locked.blockedAt) throw accountBlocked();
        await locked.update({ yandexId: profile.id, passwordHash: null }, { transaction });
        await revokeAllSessions(locked.id, transaction);
        return locked;
      });
    }
  }

  // 3. новый пользователь
  return createUser({
    email,
    passwordHash: null,
    yandexId: profile.id,
    displayName: profileDisplayName(profile),
    avatarUrl: profileAvatar(profile),
    usernameSource: profile.login ?? 'user',
  });
}

export async function yandexCallback(
  input: YandexCallbackInput,
  cookieState: string | undefined,
  meta: ClientMeta,
): Promise<SessionResult> {
  assertConfigured();
  await consumeState(input.state, cookieState);

  const token = await exchangeCodeForToken(input.code);
  const profile = parseProfile(await fetchYandexProfile(token));

  let user: User;
  try {
    user = await resolveUser(profile);
  } catch (error) {
    // одновременный первый вход двумя запросами: второй находит уже созданного пользователя
    if (!(error instanceof UniqueConstraintError) && !isDuplicate(error)) throw error;
    user = await resolveUser(profile);
  }
  if (user.blockedAt) throw accountBlocked();

  return issueSession(user, meta);
}

function isDuplicate(error: unknown): boolean {
  return (
    error instanceof HttpError &&
    (error.code === 'EMAIL_TAKEN' || error.code === 'ACCOUNT_CONFLICT')
  );
}
