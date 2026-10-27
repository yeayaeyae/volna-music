import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerTrack } from './types';

// Треки каталога в общем плеере: вход, восстановление истёкшей ссылки, смешанные очереди.

type PlayerMod = typeof import('./playerStore');
type AuthMod = typeof import('../auth/authStore');
type PromptMod = typeof import('./loginPrompt');
type ErrMod = typeof import('../api/requestError');

let player: PlayerMod;
let auth: AuthMod;
let prompt: PromptMod;
let errors: ErrMod;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const state = () => player.usePlayerStore.getState();
const audio = () => player.getAudio();

function remoteTrack(id: number, over: Partial<PlayerTrack> = {}): PlayerTrack {
  return {
    id: `remote:${id}`,
    title: `Каталог ${id}`,
    artist: 'Артист',
    source: 'remote',
    getSrc: vi.fn(async () => `/api/tracks/${id}/stream?token=t`),
    remote: { trackId: id, context: 'album' },
    ...over,
  };
}

function localTrack(id: string): PlayerTrack {
  return {
    id: `local:${id}`,
    title: `Файл ${id}`,
    artist: 'Я',
    source: 'local',
    getSrc: async () => `blob:http://localhost/${id}`,
  };
}

function setAudioTime(t: number) {
  Object.defineProperty(audio(), 'currentTime', { configurable: true, writable: true, value: t });
}

beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation((() =>
    Promise.resolve()) as never);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.stubGlobal('URL', Object.assign(URL, { revokeObjectURL: vi.fn() }));
  player = await import('./playerStore');
  auth = await import('../auth/authStore');
  prompt = await import('./loginPrompt');
  errors = await import('../api/requestError');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('гость и треки каталога', () => {
  it('гость: трек каталога не загружается, показывается приглашение войти', async () => {
    auth.useAuthStore.setState({ status: 'guest', accessToken: null, user: null });
    const track = remoteTrack(1);
    state().playQueue([track], 0);
    await flush();

    expect(prompt.useLoginPrompt.getState().open).toBe(true);
    expect(track.getSrc).not.toHaveBeenCalled();
    expect(audio().getAttribute('src')).toBeNull();
    expect(state().isPlaying).toBe(false);
    expect(state().index).toBe(0); // мини-плеер показывает выбранный трек
  });

  it('вошедший: трек каталога играет без приглашения', async () => {
    auth.useAuthStore.setState({ status: 'authed', accessToken: 't', user: null });
    state().playQueue([remoteTrack(2)], 0);
    await flush();
    expect(prompt.useLoginPrompt.getState().open).toBe(false);
    expect(audio().getAttribute('src')).toBe('/api/tracks/2/stream?token=t');
    expect(state().isPlaying).toBe(true);
  });

  it('401 от stream-url (сессия истекла) → приглашение войти, а не «не удалось воспроизвести»', async () => {
    auth.useAuthStore.setState({ status: 'authed', accessToken: 't', user: null });
    const track = remoteTrack(3, {
      getSrc: vi.fn(async () => {
        throw new errors.ApiRequestError(401, 'UNAUTHORIZED', 'Нужен вход');
      }),
    });
    state().playQueue([track], 0);
    await flush();
    expect(prompt.useLoginPrompt.getState().open).toBe(true);
    expect(state().isPlaying).toBe(false);
  });

  it('смешанная очередь: гость слушает свои файлы, на треке каталога получает приглашение', async () => {
    auth.useAuthStore.setState({ status: 'guest', accessToken: null, user: null });
    state().playQueue([localTrack('a'), remoteTrack(4)], 0);
    await flush();
    expect(audio().getAttribute('src')).toBe('blob:http://localhost/a');
    expect(prompt.useLoginPrompt.getState().open).toBe(false);

    state().next();
    await flush();
    expect(prompt.useLoginPrompt.getState().open).toBe(true);
    expect(state().index).toBe(1);
    expect(audio().getAttribute('src')).toBeNull();
  });

  it('смешанная очередь у вошедшего: локальный и каталожный треки идут подряд', async () => {
    auth.useAuthStore.setState({ status: 'authed', accessToken: 't', user: null });
    state().playQueue([localTrack('a'), remoteTrack(5), localTrack('b')], 0);
    await flush();
    state().next();
    await flush();
    expect(audio().getAttribute('src')).toBe('/api/tracks/5/stream?token=t');
    state().next();
    await flush();
    expect(audio().getAttribute('src')).toBe('blob:http://localhost/b');
  });
});

describe('истёкшая ссылка на поток', () => {
  beforeEach(() => {
    auth.useAuthStore.setState({ status: 'authed', accessToken: 't', user: null });
  });

  it('ошибка загрузки во время проигрывания: новая ссылка и продолжение с той же позиции', async () => {
    let n = 0;
    const invalidate = vi.fn();
    const track = remoteTrack(6, {
      getSrc: vi.fn(async () => `/api/tracks/6/stream?token=${++n}`),
      invalidateSrc: invalidate,
    });
    state().playQueue([track], 0);
    await flush();
    expect(audio().getAttribute('src')).toBe('/api/tracks/6/stream?token=1');

    setAudioTime(42);
    audio().dispatchEvent(new Event('error')); // Range-запрос получил 401: токен истёк
    await flush();

    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(track.getSrc).toHaveBeenCalledTimes(2);
    expect(audio().getAttribute('src')).toBe('/api/tracks/6/stream?token=2');
    expect(state().isPlaying).toBe(true);
    expect(state().currentTime).toBe(42);

    // как только метаданные новой ссылки загружены — встаём на прежнюю позицию
    setAudioTime(0);
    audio().dispatchEvent(new Event('loadedmetadata'));
    expect(audio().currentTime).toBe(42);
  });

  it('повторная ошибка после восстановления — обычная обработка (тост и следующий трек)', async () => {
    const toasts = await import('../toast/toastStore');
    state().playQueue([remoteTrack(7), remoteTrack(8)], 0);
    await flush();
    audio().dispatchEvent(new Event('error'));
    await flush();
    audio().dispatchEvent(new Event('error'));
    await flush();
    expect(state().queue[state().index]?.id).toBe('remote:8');
    expect(toasts.useToastStore.getState().toasts).toHaveLength(1);
  });

  it('play после паузы, пока ссылка истекла: берётся новая ссылка, позиция сохраняется', async () => {
    let fresh = true;
    let n = 0;
    const track = remoteTrack(9, {
      getSrc: vi.fn(async () => `/api/tracks/9/stream?token=${++n}`),
      isSrcFresh: () => fresh,
    });
    state().playQueue([track], 0);
    await flush();
    state().pause();
    setAudioTime(15);
    fresh = false; // прошло больше 30 минут

    state().play();
    await flush();

    expect(track.getSrc).toHaveBeenCalledTimes(2);
    expect(audio().getAttribute('src')).toBe('/api/tracks/9/stream?token=2');
    setAudioTime(0);
    audio().dispatchEvent(new Event('loadedmetadata'));
    expect(audio().currentTime).toBe(15);
  });

  it('play при действующей ссылке не перезапрашивает её', async () => {
    const track = remoteTrack(10, { isSrcFresh: () => true });
    state().playQueue([track], 0);
    await flush();
    state().pause();
    state().play();
    await flush();
    expect(track.getSrc).toHaveBeenCalledTimes(1);
  });
});
