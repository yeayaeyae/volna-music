import type { Transaction } from 'sequelize';
import type { AuthResponse } from '@volna/shared';
import { sequelize } from '../db/sequelize.js';
import { HttpError } from '../middleware/errors.js';
import { RefreshToken, type User } from '../models/index.js';
import { REFRESH_TOKEN_TTL_SEC } from '../lib/auth-constants.js';
import { generateRefreshToken, hashToken, signAccessToken } from '../lib/tokens.js';
import { findUserById, toPublicUser } from './user.service.js';

export interface ClientMeta {
  userAgent: string | null;
  ip: string | null;
}

export interface SessionResult extends AuthResponse {
  /** непрозрачный refresh: уходит только в cookie, в тело ответа не попадает */
  refreshToken: string;
}

const invalidRefresh = () => new HttpError(401, 'REFRESH_INVALID', 'Сессия истекла, войдите снова');
const reusedRefresh = () =>
  new HttpError(401, 'REFRESH_REUSED', 'Сессия недействительна, войдите снова');
export const accountBlocked = () => new HttpError(403, 'ACCOUNT_BLOCKED', 'Аккаунт заблокирован');

async function createRefreshRecord(
  userId: number,
  meta: ClientMeta,
  transaction?: Transaction,
): Promise<{ record: RefreshToken; token: string }> {
  const token = generateRefreshToken();
  const record = await RefreshToken.create(
    {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SEC * 1000),
      revokedAt: null,
      userAgent: meta.userAgent,
      ip: meta.ip,
      replacedById: null,
    },
    { transaction },
  );
  return { record, token };
}

async function buildSession(user: User, refreshToken: string): Promise<SessionResult> {
  return {
    accessToken: await signAccessToken(user.id, user.role),
    refreshToken,
    user: toPublicUser(user),
  };
}

/** Новая сессия (новая запись refresh_tokens) - вход, регистрация, Яндекс. */
export async function issueSession(user: User, meta: ClientMeta): Promise<SessionResult> {
  const { token } = await createRefreshRecord(user.id, meta);
  return buildSession(user, token);
}

/** Отзывает все активные refresh пользователя. */
export async function revokeAllSessions(userId: number, transaction?: Transaction): Promise<void> {
  await RefreshToken.update(
    { revokedAt: new Date() },
    { where: { userId, revokedAt: null }, transaction },
  );
}

/** Ротация refresh с reuse detection (docs/API.md, «Токены и cookie»). */
export async function rotateSession(
  rawToken: string | undefined,
  meta: ClientMeta,
): Promise<SessionResult> {
  if (!rawToken) throw invalidRefresh();

  const record = await RefreshToken.findOne({ where: { tokenHash: hashToken(rawToken) } });
  if (!record) throw invalidRefresh();

  if (record.revokedAt) {
    await revokeAllSessions(record.userId);
    throw reusedRefresh();
  }
  if (record.expiresAt.getTime() <= Date.now()) throw invalidRefresh();

  const user = await findUserById(record.userId);
  if (!user) throw invalidRefresh();
  if (user.blockedAt) {
    await RefreshToken.update({ revokedAt: new Date() }, { where: { id: record.id } });
    throw accountBlocked();
  }

  // условный UPDATE делает ротацию атомарной: из двух параллельных запросов выиграет один,
  // второй увидит уже отозванный токен и будет расценен как повторное использование
  const next = await sequelize.transaction(async (transaction) => {
    const [affected] = await RefreshToken.update(
      { revokedAt: new Date() },
      { where: { id: record.id, revokedAt: null }, transaction },
    );
    if (affected === 0) return null;
    const created = await createRefreshRecord(user.id, meta, transaction);
    await RefreshToken.update(
      { replacedById: created.record.id },
      { where: { id: record.id }, transaction },
    );
    return created;
  });
  if (!next) {
    await revokeAllSessions(record.userId);
    throw reusedRefresh();
  }
  return buildSession(user, next.token);
}

/** Выход: отзывает только текущий refresh; неизвестный токен - не ошибка. */
export async function revokeSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await RefreshToken.update(
    { revokedAt: new Date() },
    { where: { tokenHash: hashToken(rawToken), revokedAt: null } },
  );
}
