import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerTrack } from './types';

type Mod = typeof import('./playerStore');
type ToastMod = typeof import('../toast/toastStore');

let mod: Mod;
let toasts: ToastMod;
let play: ReturnType<typeof vi.fn>;
let revoke: ReturnType<typeof vi.fn>;

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function makeTrack(id: string, overrides: Partial<PlayerTrack> = {}): PlayerTrack {
  return {
    id,
    title: `Track ${id}`,
    artist: 'Artist',
    source: 'remote',
    getSrc: async () => `https://example.test/${id}.mp3`,
    ...overrides,
  };
}

const tracks = (n: number) => Array.from({ length: n }, (_, i) => makeTrack(String(i)));

function setAudioTime(t: number) {
  Object.defineProperty(mod.getAudio(), 'currentTime', {
    configurable: true,
    writable: true,
    value: t,
  });
}

const state = () => mod.usePlayerStore.getState();
const currentId = () => mod.selectCurrentTrack(state())?.id;

beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  play = vi.fn(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play as never);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  revoke = vi.fn();
  vi.stubGlobal('URL', Object.assign(URL, { revokeObjectURL: revoke }));
  mod = await import('./playerStore');
  toasts = await import('../toast/toastStore');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('playQueue', () => {
  it('запускает трек с нужной позиции и начинает воспроизведение', async () => {
    state().playQueue(tracks(3), 1);
    await flush();
    expect(state().index).toBe(1);
    expect(state().isPlaying).toBe(true);
    expect(play).toHaveBeenCalled();
    expect(mod.getAudio().getAttribute('src')).toBe('https://example.test/1.mp3');
  });

  it('не создаёт новый аудио-элемент при повторных запусках', async () => {
    const audio = mod.getAudio();
    state().playQueue(tracks(2), 0);
    await flush();
    state().playQueue(tracks(2), 1);
    await flush();
    expect(mod.getAudio()).toBe(audio);
  });

  it('игнорирует пустую очередь', () => {
    state().playQueue([], 0);
    expect(state().index).toBe(-1);
  });
});

describe('next / prev', () => {
  it('next переходит к следующему треку', async () => {
    state().playQueue(tracks(3), 0);
    await flush();
    state().next();
    await flush();
    expect(currentId()).toBe('1');
  });

  it('prev в первые 3 секунды — предыдущий трек', async () => {
    state().playQueue(tracks(3), 2);
    await flush();
    setAudioTime(2.5);
    state().prev();
    await flush();
    expect(currentId()).toBe('1');
  });

  it('prev после 3 секунд — в начало текущего трека', async () => {
    state().playQueue(tracks(3), 2);
    await flush();
    setAudioTime(10);
    state().prev();
    await flush();
    expect(currentId()).toBe('2');
    expect(mod.getAudio().currentTime).toBe(0);
  });

  it('prev на первом треке при repeat=off остаётся на нём', async () => {
    state().playQueue(tracks(3), 0);
    await flush();
    setAudioTime(1);
    state().prev();
    await flush();
    expect(currentId()).toBe('0');
  });

  it('prev на первом треке при repeat=all переходит к последнему', async () => {
    state().cycleRepeat(); // all
    state().playQueue(tracks(3), 0);
    await flush();
    setAudioTime(1);
    state().prev();
    await flush();
    expect(currentId()).toBe('2');
  });

  it('next на последнем треке: repeat=off останавливает, repeat=all возвращает к началу', async () => {
    state().playQueue(tracks(2), 1);
    await flush();
    state().next();
    await flush();
    expect(state().isPlaying).toBe(false);
    expect(currentId()).toBe('1');

    state().cycleRepeat(); // all
    state().next();
    await flush();
    expect(currentId()).toBe('0');
  });
});

describe('окончание трека', () => {
  it('repeat=one повторяет тот же трек', async () => {
    state().cycleRepeat();
    state().cycleRepeat(); // one
    expect(state().repeat).toBe('one');
    state().playQueue(tracks(3), 1);
    await flush();
    play.mockClear();
    mod.getAudio().dispatchEvent(new Event('ended'));
    await flush();
    expect(currentId()).toBe('1');
    expect(play).toHaveBeenCalled();
  });

  it('переходит к следующему, а после последнего при repeat=off останавливается', async () => {
    state().playQueue(tracks(2), 0);
    await flush();
    mod.getAudio().dispatchEvent(new Event('ended'));
    await flush();
    expect(currentId()).toBe('1');
    mod.getAudio().dispatchEvent(new Event('ended'));
    await flush();
    expect(state().isPlaying).toBe(false);
    expect(currentId()).toBe('1');
  });
});

describe('shuffle и repeat', () => {
  it('shuffle оставляет текущий трек первым, выключение возвращает исходный порядок', async () => {
    const list = tracks(6);
    state().playQueue(list, 3);
    await flush();
    state().toggleShuffle();
    expect(state().shuffle).toBe(true);
    expect(state().index).toBe(0);
    expect(state().queue[0]?.id).toBe('3');
    expect(
      state()
        .queue.map((t) => t.id)
        .sort(),
    ).toEqual(['0', '1', '2', '3', '4', '5']);

    state().toggleShuffle();
    expect(state().queue.map((t) => t.id)).toEqual(['0', '1', '2', '3', '4', '5']);
    expect(state().index).toBe(3);
  });

  it('playQueue с shuffle=true стартует с выбранного трека', async () => {
    state().playQueue(tracks(5), 2, { shuffle: true });
    await flush();
    expect(currentId()).toBe('2');
    expect(state().queue).toHaveLength(5);
  });

  it('cycleRepeat идёт по кругу off → all → one → off', () => {
    expect(state().repeat).toBe('off');
    state().cycleRepeat();
    expect(state().repeat).toBe('all');
    state().cycleRepeat();
    expect(state().repeat).toBe('one');
    state().cycleRepeat();
    expect(state().repeat).toBe('off');
  });
});

describe('очередь', () => {
  it('addToQueue добавляет в конец, playNext — сразу после текущего', async () => {
    state().playQueue(tracks(3), 0);
    await flush();
    state().addToQueue(makeTrack('x'));
    state().playNext(makeTrack('y'));
    expect(state().queue.map((t) => t.id)).toEqual(['0', 'y', '1', '2', 'x']);
  });

  it('removeFromQueue: удаление играющего трека переключает на следующий', async () => {
    state().playQueue(tracks(3), 1);
    await flush();
    state().removeFromQueue(['1']);
    await flush();
    expect(currentId()).toBe('2');
    expect(state().queue.map((t) => t.id)).toEqual(['0', '2']);
    expect(state().isPlaying).toBe(true);
  });

  it('removeFromQueue: удаление единственного трека очищает плеер', async () => {
    state().playQueue(tracks(1), 0);
    await flush();
    state().removeFromQueue(['0']);
    expect(state().index).toBe(-1);
    expect(state().isPlaying).toBe(false);
  });
});

describe('громкость', () => {
  it('ограничивает диапазон и сохраняет в localStorage', () => {
    state().setVolume(1.7);
    expect(state().volume).toBe(1);
    state().setVolume(0.35);
    expect(mod.getAudio().volume).toBeCloseTo(0.35);
    expect(JSON.parse(localStorage.getItem('volna:player-prefs') ?? '{}').volume).toBe(0.35);
  });

  it('восстанавливает громкость при старте', async () => {
    localStorage.setItem(
      'volna:player-prefs',
      JSON.stringify({ volume: 0.2, muted: true, repeat: 'all', shuffle: false }),
    );
    vi.resetModules();
    mod = await import('./playerStore');
    expect(state().volume).toBe(0.2);
    expect(state().muted).toBe(true);
    expect(state().repeat).toBe('all');
  });
});

describe('ошибки и object URL', () => {
  it('при ошибке показывает тост и переходит к следующему треку', async () => {
    const list = [
      makeTrack('0'),
      makeTrack('1', { getSrc: () => Promise.reject(new Error('нет файла')) }),
      makeTrack('2'),
    ];
    state().playQueue(list, 1);
    await flush();
    expect(currentId()).toBe('2');
    expect(toasts.useToastStore.getState().toasts.map((t) => t.message)).toContain(
      'Не удалось воспроизвести трек',
    );
  });

  it('если все треки не играют — останавливается, а не зацикливается', async () => {
    const bad = (id: string) => makeTrack(id, { getSrc: () => Promise.reject(new Error('x')) });
    state().cycleRepeat(); // all
    state().playQueue([bad('0'), bad('1')], 0);
    await flush();
    await flush();
    expect(state().isPlaying).toBe(false);
  });

  it('ошибка в аудио-элементе → одна попытка восстановить поток каталога, затем следующий трек', async () => {
    state().playQueue(tracks(2), 0);
    await flush();
    mod.getAudio().dispatchEvent(new Event('error'));
    await flush();
    // ссылка могла истечь: тот же трек запрашивается заново, тоста ещё нет
    expect(currentId()).toBe('0');
    expect(toasts.useToastStore.getState().toasts).toHaveLength(0);
    mod.getAudio().dispatchEvent(new Event('error'));
    await flush();
    expect(currentId()).toBe('1');
    expect(toasts.useToastStore.getState().toasts).toHaveLength(1);
  });

  it('ошибка локального файла → сразу следующий трек (без повторной попытки)', async () => {
    const local = (id: string) => makeTrack(id, { source: 'local' });
    state().playQueue([local('a'), local('b')], 0);
    await flush();
    mod.getAudio().dispatchEvent(new Event('error'));
    await flush();
    expect(currentId()).toBe('b');
    expect(toasts.useToastStore.getState().toasts).toHaveLength(1);
  });

  it('освобождает object URL предыдущего локального трека при смене', async () => {
    const local = (id: string) =>
      makeTrack(id, { source: 'local', getSrc: async () => `blob:http://localhost/${id}` });
    state().playQueue([local('a'), local('b')], 0);
    await flush();
    expect(revoke).not.toHaveBeenCalled();
    state().next();
    await flush();
    expect(revoke).toHaveBeenCalledWith('blob:http://localhost/a');
    expect(revoke).not.toHaveBeenCalledWith('blob:http://localhost/b');
  });

  it('не освобождает URL серверных треков', async () => {
    state().playQueue(tracks(2), 0);
    await flush();
    state().next();
    await flush();
    expect(revoke).not.toHaveBeenCalled();
  });
});
