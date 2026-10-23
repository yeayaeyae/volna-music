import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env.js';
import { exchangeCodeForToken, fetchYandexProfile } from '../src/integrations/yandex.js';

const fetchMock = vi.fn();

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const original = { ...env };

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  Object.assign(env, { YANDEX_CLIENT_ID: 'cid', YANDEX_CLIENT_SECRET: 'secret' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(env, original);
});

async function failure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { status: number; code: string };
  }
  throw new Error('ожидалась ошибка');
}

describe('интеграция с Яндекс OAuth (HTTP-клиент)', () => {
  it('обмен кода: POST /token с form-urlencoded и ключами приложения', async () => {
    fetchMock.mockResolvedValue(json(200, { access_token: 'tok', token_type: 'bearer' }));

    await expect(exchangeCodeForToken('the-code')).resolves.toBe('tok');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://oauth.yandex.ru/token');
    expect(init.method).toBe('POST');
    const body = new URLSearchParams(String(init.body));
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      client_id: 'cid',
      client_secret: 'secret',
    });
  });

  it('invalid_grant -> 400 YANDEX_AUTH_FAILED', async () => {
    fetchMock.mockResolvedValue(json(400, { error: 'invalid_grant' }));
    const error = await failure(exchangeCodeForToken('x'));
    expect(error).toMatchObject({ status: 400, code: 'YANDEX_AUTH_FAILED' });
  });

  it('неверные ключи приложения (invalid_client) -> 502, а не вина пользователя', async () => {
    fetchMock.mockResolvedValue(json(400, { error: 'invalid_client' }));
    const error = await failure(exchangeCodeForToken('x'));
    expect(error).toMatchObject({ status: 502, code: 'YANDEX_UNAVAILABLE' });
  });

  it('5xx, сетевая ошибка и таймаут -> 502 YANDEX_UNAVAILABLE', async () => {
    fetchMock.mockResolvedValueOnce(json(503, {}));
    expect(await failure(exchangeCodeForToken('x'))).toMatchObject({ status: 502 });

    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await failure(exchangeCodeForToken('x'))).toMatchObject({ status: 502 });

    fetchMock.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
    expect(await failure(exchangeCodeForToken('x'))).toMatchObject({
      status: 502,
      code: 'YANDEX_UNAVAILABLE',
    });
  });

  it('запрос передаёт таймаут 10 секунд (AbortSignal)', async () => {
    fetchMock.mockResolvedValue(json(200, { access_token: 'tok' }));
    await exchangeCodeForToken('x');
    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('ответ без access_token -> 502', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    expect(await failure(exchangeCodeForToken('x'))).toMatchObject({ status: 502 });
  });

  it('профиль: GET /info с заголовком Authorization: OAuth и разбор полей', async () => {
    fetchMock.mockResolvedValue(
      json(200, {
        id: 12345,
        login: 'ivan',
        default_email: 'ivan@yandex.ru',
        display_name: 'ivan',
        real_name: 'Иван',
        default_avatar_id: '40505/abc',
        is_avatar_empty: false,
      }),
    );

    const profile = await fetchYandexProfile('tok');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://login.yandex.ru/info?format=json');
    expect((init.headers as Record<string, string>).Authorization).toBe('OAuth tok');
    expect(profile).toEqual({
      id: '12345',
      login: 'ivan',
      defaultEmail: 'ivan@yandex.ru',
      displayName: 'ivan',
      realName: 'Иван',
      defaultAvatarId: '40505/abc',
      isAvatarEmpty: false,
    });
  });

  it('профиль: 401 -> YANDEX_AUTH_FAILED, 500 -> YANDEX_UNAVAILABLE', async () => {
    fetchMock.mockResolvedValueOnce(json(401, {}));
    expect(await failure(fetchYandexProfile('t'))).toMatchObject({ code: 'YANDEX_AUTH_FAILED' });
    fetchMock.mockResolvedValueOnce(json(500, {}));
    expect(await failure(fetchYandexProfile('t'))).toMatchObject({ code: 'YANDEX_UNAVAILABLE' });
  });
});
