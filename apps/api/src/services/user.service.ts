import { randomInt } from 'node:crypto';
import { UniqueConstraintError } from 'sequelize';
import type { PublicUser } from '@volna/shared';
import { User } from '../models/index.js';
import { HttpError } from '../middleware/errors.js';

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    role: user.role,
    hasPassword: user.passwordHash !== null,
    yandexLinked: user.yandexId !== null,
    createdAt: user.createdAt.toISOString(),
  };
}

// scope 'withPassword' нужен, чтобы знать hasPassword и проверять пароль; хэш наружу не уходит
export function findUserById(id: number): Promise<User | null> {
  return User.scope('withPassword').findByPk(id);
}

export function findUserByEmail(email: string): Promise<User | null> {
  return User.scope('withPassword').findOne({ where: { email } });
}

export function findUserByYandexId(yandexId: string): Promise<User | null> {
  return User.scope('withPassword').findOne({ where: { yandexId } });
}

/** База username по правилу из USER_STORIES 3.1. */
export function usernameBase(raw: string): string {
  let base = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 25);
  if (base.length < 3) base = `user${base}`.slice(0, 25);
  return base;
}

const USERNAME_ATTEMPTS = 5;

function violatedConstraint(error: unknown): string | null {
  if (!(error instanceof UniqueConstraintError)) return null;
  const constraint = (error.parent as { constraint?: string } | undefined)?.constraint;
  return constraint ?? 'unknown';
}

export interface NewUser {
  email: string | null;
  passwordHash: string | null;
  yandexId?: string | null;
  displayName: string;
  avatarUrl?: string | null;
  /** явно заданный username; при занятости - 409 USERNAME_TAKEN */
  username?: string;
  /** источник для генерации username, если явный не задан */
  usernameSource: string;
}

/**
 * Создаёт пользователя с ролью listener. Уникальность проверяется ограничениями БД (нет гонки
 * «проверил - вставил»): нарушение email -> 409 EMAIL_TAKEN, явного username -> 409 USERNAME_TAKEN,
 * сгенерированного username -> повтор с суффиксом _NNNN (до 5 попыток, затем 500).
 */
export async function createUser(input: NewUser): Promise<User> {
  const base = usernameBase(input.usernameSource);
  for (let attempt = 0; attempt < USERNAME_ATTEMPTS; attempt += 1) {
    const username =
      input.username ??
      (attempt === 0 ? base : `${base}_${String(randomInt(10000)).padStart(4, '0')}`);
    try {
      return await User.create({
        email: input.email,
        passwordHash: input.passwordHash,
        yandexId: input.yandexId ?? null,
        displayName: input.displayName,
        username,
        avatarUrl: input.avatarUrl ?? null,
        role: 'listener',
      });
    } catch (error) {
      const constraint = violatedConstraint(error);
      if (constraint === null) throw error;
      if (constraint === 'users_email_key') {
        throw new HttpError(409, 'EMAIL_TAKEN', 'Этот email уже используется');
      }
      if (constraint === 'users_username_key') {
        if (input.username) {
          throw new HttpError(409, 'USERNAME_TAKEN', 'Это имя пользователя занято');
        }
        continue;
      }
      if (constraint === 'users_yandex_id_key') {
        throw new HttpError(409, 'ACCOUNT_CONFLICT', 'Этот аккаунт Яндекса уже привязан');
      }
      throw error;
    }
  }
  throw new Error('Не удалось сгенерировать уникальный username');
}
