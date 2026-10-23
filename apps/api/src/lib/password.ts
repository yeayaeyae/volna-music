import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, env.BCRYPT_COST);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

let dummyHash: Promise<string> | undefined;

/**
 * Фиктивная проверка для несуществующего пользователя / аккаунта без пароля:
 * время ответа не должно выдавать, существует ли email.
 */
export async function verifyDummyPassword(password: string): Promise<void> {
  dummyHash ??= hashPassword('volna-dummy-password-1');
  await bcrypt.compare(password, await dummyHash);
}
