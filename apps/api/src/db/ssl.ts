import type { Options } from 'sequelize';

/**
 * SSL-настройки подключения к PostgreSQL по параметру sslmode в DATABASE_URL (как у libpq/Neon).
 * Дублируется в sequelize-cli.config.cjs (CommonJS): менять обе копии вместе, тест сверяет их.
 *  - disable / allow / prefer / без параметра - без SSL;
 *  - require / no-verify - шифрование без проверки сертификата (как libpq);
 *  - verify-ca / verify-full - шифрование с проверкой сертификата.
 */
export function dialectOptionsFor(databaseUrl: string): Options['dialectOptions'] {
  return databaseConfig(databaseUrl).dialectOptions;
}

/** Параметры URL, которые разбирает libpq/pg, а не Sequelize: убираем из строки подключения. */
const SSL_PARAMS = ['sslmode', 'uselibpqcompat', 'channel_binding'];

/**
 * Строка подключения без SSL-параметров + dialectOptions.ssl. Сами параметры из URL убираем:
 * Sequelize копирует их в dialectOptions поверх наших настроек, а pg трактует sslmode=require
 * как verify-full (и предупреждает об этом).
 */
export function databaseConfig(databaseUrl: string): {
  url: string;
  dialectOptions: Options['dialectOptions'];
} {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    return { url: databaseUrl, dialectOptions: undefined };
  }
  const sslmode = url.searchParams.get('sslmode');
  const ssl =
    sslmode === 'require' ||
    sslmode === 'no-verify' ||
    sslmode === 'verify-ca' ||
    sslmode === 'verify-full';
  if (!ssl) return { url: databaseUrl, dialectOptions: undefined };
  const verify = sslmode === 'verify-ca' || sslmode === 'verify-full';
  for (const name of SSL_PARAMS) url.searchParams.delete(name);
  return {
    url: url.toString(),
    dialectOptions: { ssl: { require: true, rejectUnauthorized: verify } },
  };
}
