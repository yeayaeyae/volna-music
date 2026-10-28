import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { databaseConfig } from '../src/db/ssl.js';

const requireCjs = createRequire(import.meta.url);

function cliConfig(databaseUrl: string) {
  const previous = process.env.DATABASE_URL;
  process.env.DATABASE_URL = databaseUrl;
  const file = requireCjs.resolve('../src/db/sequelize-cli.config.cjs');
  delete requireCjs.cache[file];
  try {
    return (requireCjs(file) as { production: { url: string; dialectOptions: unknown } })
      .production;
  } finally {
    if (previous === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous;
  }
}

const NEON = 'postgres://u:p@ep-x.neon.tech/db?sslmode=require&channel_binding=require';

describe('SSL подключения к БД по sslmode', () => {
  it('sslmode=require включает SSL и убирает параметры из URL', () => {
    const cfg = databaseConfig(NEON);
    expect(cfg.dialectOptions).toEqual({ ssl: { require: true, rejectUnauthorized: false } });
    expect(cfg.url).not.toContain('sslmode');
    expect(cfg.url).not.toContain('channel_binding');
    expect(cfg.url).toContain('ep-x.neon.tech/db');
  });

  it('verify-full проверяет сертификат', () => {
    expect(databaseConfig('postgres://u:p@h/db?sslmode=verify-full').dialectOptions).toEqual({
      ssl: { require: true, rejectUnauthorized: true },
    });
  });

  it('без sslmode (и disable/prefer) SSL не включается, URL не меняется', () => {
    for (const url of [
      'postgres://u:p@h/db',
      'postgres://u:p@h/db?sslmode=disable',
      'postgres://u:p@h/db?sslmode=prefer',
    ]) {
      expect(databaseConfig(url)).toEqual({ url, dialectOptions: undefined });
    }
  });

  it('мусор вместо URL не роняет конфиг', () => {
    expect(databaseConfig('not a url').dialectOptions).toBeUndefined();
  });

  it('конфиг sequelize-cli даёт то же самое', () => {
    for (const url of [NEON, 'postgres://u:p@h/db?sslmode=verify-ca', 'postgres://u:p@h/db']) {
      const expected = databaseConfig(url);
      const cli = cliConfig(url);
      expect(cli.url).toBe(expected.url);
      expect(cli.dialectOptions).toEqual(expected.dialectOptions);
    }
  });
});
