import { z } from 'zod';

// Схемы и типы аутентификации (контракт: docs/API.md, раздел Auth).
// Нормализация (trim, нижний регистр) выполняется схемами, поэтому сервис получает уже чистые значения.

export const USER_ROLES = ['listener', 'artist', 'moderator', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** Коды ошибок auth и settings (поле error.code). */
export const AUTH_ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  INVALID_STATE: 'INVALID_STATE',
  YANDEX_AUTH_FAILED: 'YANDEX_AUTH_FAILED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  UNAUTHORIZED: 'UNAUTHORIZED',
  REFRESH_INVALID: 'REFRESH_INVALID',
  REFRESH_REUSED: 'REFRESH_REUSED',
  ACCOUNT_BLOCKED: 'ACCOUNT_BLOCKED',
  FORBIDDEN: 'FORBIDDEN',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  USERNAME_TAKEN: 'USERNAME_TAKEN',
  ACCOUNT_CONFLICT: 'ACCOUNT_CONFLICT',
  RATE_LIMITED: 'RATE_LIMITED',
  YANDEX_UNAVAILABLE: 'YANDEX_UNAVAILABLE',
  YANDEX_NOT_CONFIGURED: 'YANDEX_NOT_CONFIGURED',
} as const;
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES];

const requiredString = (field: string) => z.string({ error: `Поле «${field}» обязательно` });

const emailSchema = requiredString('email')
  .trim()
  .toLowerCase()
  .max(254, 'Email не длиннее 254 символов')
  .pipe(z.email('Введите корректный email'));

/** Длина в байтах UTF-8: bcrypt учитывает только первые 72 байта. */
const utf8Length = (value: string) => new TextEncoder().encode(value).length;

export const passwordSchema = requiredString('пароль')
  .min(8, 'Пароль должен быть не короче 8 символов')
  .max(72, 'Пароль должен быть не длиннее 72 символов')
  .refine((v) => utf8Length(v) <= 72, 'Пароль не длиннее 72 байт (кириллица занимает 2 байта)')
  .refine((v) => /\p{L}/u.test(v), 'Пароль должен содержать хотя бы одну букву')
  .refine((v) => /\d/.test(v), 'Пароль должен содержать хотя бы одну цифру');

/**
 * Видимый символ: не пробельный (\p{Z}), не служебный (\p{C}: управляющие, форматирующие
 * вроде U+200B-U+200D, U+2060, U+FEFF), не «пустые» буквы-заполнители (Брайль U+2800, Hangul fillers)
 * и не комбинирующий знак (\p{M}: CGJ U+034F, селекторы вариантов U+FE00-FE0F, U+E0100-E01EF).
 * Комбинирующие знаки сами ничего не рисуют, нужен хотя бы один базовый символ:
 * «❤️» (❤ + U+FE0F) и «ábc» проходят, одиночные U+FE0F / U+034F - нет.
 */
export const VISIBLE_CHAR = new RegExp(
  '[^\\p{Z}\\p{C}\\p{M}\u200B-\u200D\u2060\uFEFF\u2800\u115F\u1160\u3164\uFFA0]',
  'u',
);

export const displayNameSchema = requiredString('имя')
  .trim()
  .min(1, 'Укажите имя')
  .max(50, 'Имя не длиннее 50 символов')
  .refine((v) => !/\p{Cc}/u.test(v), 'Имя содержит недопустимые символы')
  .refine((v) => VISIBLE_CHAR.test(v), 'Имя должно содержать хотя бы один видимый символ');

export const usernameSchema = requiredString('username')
  .trim()
  .toLowerCase()
  .min(3, 'Имя пользователя не короче 3 символов')
  .max(30, 'Имя пользователя не длиннее 30 символов')
  .regex(/^[a-z0-9_]+$/, 'Допустимы латинские буквы, цифры и «_»');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  username: usernameSchema.optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  // формат пароля при входе не проверяем, чтобы не раскрывать политику паролей
  password: requiredString('пароль').min(1, 'Введите пароль').max(1024, 'Пароль слишком длинный'),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const yandexCallbackSchema = z.object({
  code: requiredString('code').trim().min(1, 'Не передан code').max(512),
  state: requiredString('state').min(1, 'Не передан state').max(2048),
});
export type YandexCallbackInput = z.infer<typeof yandexCallbackSchema>;

export interface PublicUser {
  id: number;
  email: string | null;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  role: UserRole;
  hasPassword: boolean;
  yandexLinked: boolean;
  /** ISO 8601 */
  createdAt: string;
}

export interface AuthResponse {
  accessToken: string;
  user: PublicUser;
}

export interface MeResponse {
  user: PublicUser;
}

export interface YandexUrlResponse {
  url: string;
}

export interface ValidationErrorDetail {
  field: string;
  message: string;
}
