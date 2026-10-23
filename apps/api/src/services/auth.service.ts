import type { LoginInput, RegisterInput } from '@volna/shared';
import { HttpError } from '../middleware/errors.js';
import { hashPassword, verifyDummyPassword, verifyPassword } from '../lib/password.js';
import {
  accountBlocked,
  issueSession,
  type ClientMeta,
  type SessionResult,
} from './session.service.js';
import { createUser, findUserByEmail } from './user.service.js';

export async function register(input: RegisterInput, meta: ClientMeta): Promise<SessionResult> {
  const passwordHash = await hashPassword(input.password);
  // роль всегда listener: поле role из тела отброшено схемой
  const user = await createUser({
    email: input.email,
    passwordHash,
    displayName: input.displayName,
    username: input.username,
    usernameSource: input.email.split('@')[0] ?? 'user',
  });
  return issueSession(user, meta);
}

const MAX_PASSWORD_BYTES = 72;

const invalidCredentials = () =>
  new HttpError(401, 'INVALID_CREDENTIALS', 'Неверный email или пароль');

export async function login(input: LoginInput, meta: ClientMeta): Promise<SessionResult> {
  const user = await findUserByEmail(input.email);

  // bcrypt молча отбрасывает байты после 72-го: такой пароль не мог быть задан при регистрации,
  // а принять его значило бы пропустить любой суффикс. Причину не раскрываем - тот же ответ.
  const tooLong = Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES;

  if (!user?.passwordHash || tooLong) {
    // нет пользователя или аккаунт только для Яндекса: выравниваем время ответа
    await verifyDummyPassword(input.password);
    throw invalidCredentials();
  }
  if (!(await verifyPassword(input.password, user.passwordHash))) throw invalidCredentials();
  if (user.blockedAt) throw accountBlocked();

  return issueSession(user, meta);
}
