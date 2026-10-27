import { describe, expect, it, vi } from 'vitest';
import { createListenReporter, type ListenAudio } from './listenReporter';
import type { PlayContext, PlayerTrack } from './types';

class FakeAudio implements ListenAudio {
  currentTime = 0;
  playbackRate = 1;
  paused = false;
  private listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, l: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(l);
  }
  removeEventListener(type: string, l: () => void) {
    this.listeners.get(type)?.delete(l);
  }
  emit(type: string) {
    this.listeners.get(type)?.forEach((l) => l());
  }
  /** Естественный ход: seconds секунд шагами по 0.25 с (как timeupdate). */
  play(seconds: number, step = 0.25) {
    const n = Math.round(seconds / step);
    for (let i = 0; i < n; i++) {
      this.currentTime += step * this.playbackRate;
      this.emit('timeupdate');
    }
  }
  seek(to: number) {
    this.currentTime = to;
    this.emit('seeking');
    this.emit('timeupdate');
  }
}

const remote = (id: number, context: PlayContext = 'album'): PlayerTrack => ({
  id: `remote:${id}`,
  title: 't',
  artist: 'a',
  source: 'remote',
  getSrc: async () => '',
  remote: { trackId: id, context },
});
const local: PlayerTrack = {
  id: 'local:x',
  title: 't',
  artist: 'a',
  source: 'local',
  getSrc: async () => '',
};

function setup(initial: PlayerTrack | undefined) {
  const audio = new FakeAudio();
  let track = initial;
  const send = vi.fn();
  const dispose = createListenReporter({ audio, getTrack: () => track, send });
  return { audio, send, dispose, setTrack: (t: PlayerTrack | undefined) => (track = t) };
}

describe('отчёт о прослушивании', () => {
  it('до 30 секунд ничего не отправляется, на 30-й секунде — ровно один раз с контекстом', () => {
    const { audio, send } = setup(remote(7, 'search'));
    audio.play(29.5);
    expect(send).not.toHaveBeenCalled();
    audio.play(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(7, 30, 'search');
    audio.play(60);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('перемотка вперёд не засчитывается как прослушивание', () => {
    const { audio, send } = setup(remote(1));
    audio.play(10);
    audio.seek(200); // скачок на 190 с
    audio.play(10);
    expect(send).not.toHaveBeenCalled();
    audio.play(10.5); // 10 + 10 + 10.5 фактического проигрывания
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1]).toBe(30);
  });

  it('перемотка назад и вперёд туда-сюда не накручивает счётчик', () => {
    const { audio, send } = setup(remote(1));
    for (let i = 0; i < 20; i++) {
      audio.play(1);
      audio.seek(100);
      audio.seek(0);
    }
    expect(send).not.toHaveBeenCalled();
  });

  it('пауза не идёт в зачёт', () => {
    const { audio, send } = setup(remote(1));
    audio.play(20);
    audio.paused = true;
    audio.emit('pause');
    for (let i = 0; i < 100; i++) audio.emit('timeupdate');
    audio.paused = false;
    audio.play(5);
    expect(send).not.toHaveBeenCalled();
  });

  it('локальные файлы не отправляются', () => {
    const { audio, send } = setup(local);
    audio.play(120);
    expect(send).not.toHaveBeenCalled();
  });

  it('смена трека начинает отсчёт заново; каждый запущенный трек отправляется один раз', () => {
    const { audio, send, setTrack } = setup(remote(1));
    audio.play(20);
    setTrack(remote(2));
    audio.seek(0);
    audio.play(20);
    expect(send).not.toHaveBeenCalled(); // 20 + 20 не складываются
    audio.play(10);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(2, 30, 'album');
  });

  it('трек доигран и запущен снова (repeat one): новый запуск — новый отчёт', () => {
    const { audio, send } = setup(remote(1));
    audio.play(30.5); // первый замер — только точка отсчёта
    expect(send).toHaveBeenCalledTimes(1);
    audio.emit('ended');
    audio.seek(0);
    audio.play(30.5);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('ускоренное воспроизведение считается по времени трека (честное медиавремя)', () => {
    const { audio, send } = setup(remote(1));
    audio.playbackRate = 4;
    audio.play(30.5);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[1]).toBe(30);
  });

  it('после dispose события игнорируются', () => {
    const { audio, send, dispose } = setup(remote(1));
    dispose();
    audio.play(60);
    expect(send).not.toHaveBeenCalled();
  });
});
