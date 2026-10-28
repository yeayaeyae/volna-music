import { create } from 'zustand';
import { ApiRequestError } from '../api/requestError';
import { useAuthStore } from '../auth/authStore';
import { pushToast } from '../toast/toastStore';
import { showLoginPrompt } from './loginPrompt';
import { getNextIndex, getPrevIndex, shuffleArray } from './queue';
import type { PlayerTrack, RepeatMode } from './types';

/** Если трек играет дольше этого порога, «назад» перематывает в начало, а не к предыдущему. */
export const PREV_RESTART_THRESHOLD_SEC = 3;
const PREFS_KEY = 'volna:player-prefs';

interface Prefs {
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
}

const DEFAULT_PREFS: Prefs = { volume: 0.8, muted: false, shuffle: false, repeat: 'off' };

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function loadPrefs(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<Prefs> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_PREFS;
    return {
      volume:
        typeof raw.volume === 'number' && Number.isFinite(raw.volume)
          ? clamp(raw.volume, 0, 1)
          : DEFAULT_PREFS.volume,
      muted: raw.muted === true,
      shuffle: raw.shuffle === true,
      repeat: raw.repeat === 'all' || raw.repeat === 'one' ? raw.repeat : 'off',
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* localStorage недоступен — не критично */
  }
}

export interface PlayerState {
  queue: PlayerTrack[];
  /** Исходный порядок очереди, пока включён shuffle (иначе null). */
  unshuffled: PlayerTrack[] | null;
  /** Индекс текущего трека в queue, -1 если очередь пуста. */
  index: number;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;

  playQueue: (tracks: PlayerTrack[], startIndex?: number, opts?: { shuffle?: boolean }) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  seek: (sec: number) => void;
  seekBy: (deltaSec: number) => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  addToQueue: (tracks: PlayerTrack | PlayerTrack[]) => void;
  playNext: (track: PlayerTrack) => void;
  /** Убирает треки из очереди (например, после удаления файла). Если играл один из них — идёт дальше. */
  removeFromQueue: (trackIds: string[]) => void;
}

// ── единственный HTMLAudioElement на всё приложение ─────────────────────────
const audio: HTMLAudioElement = new Audio();
audio.preload = 'auto';

export function getAudio(): HTMLAudioElement {
  return audio;
}

// ── внутреннее состояние загрузки ───────────────────────────────────────────
let loadToken = 0;
let switching = false;
let errorStreak = 0;
let currentSrc: { url: string; owned: boolean } | null = null;
/** Позиция, с которой продолжить после перезагрузки потока (истёкшая ссылка каталога). */
let pendingSeek: number | null = null;
/** Сколько раз подряд пробовали восстановить поток каталога новой ссылкой. */
let remoteRecoveries = 0;

function releaseSrc(src: { url: string; owned: boolean } | null) {
  if (src?.owned) URL.revokeObjectURL(src.url);
}

/** Гостю звук каталога недоступен: stream-url требует входа (401) или сессия только что истекла. */
function isLoginRequired(e: unknown): boolean {
  return e instanceof ApiRequestError && (e.status === 401 || e.code === 'UNAUTHORIZED');
}

const initialPrefs = loadPrefs();
/** Последняя ненулевая громкость: к ней возвращаемся, когда звук включают при громкости 0. */
let lastAudibleVolume = initialPrefs.volume > 0 ? initialPrefs.volume : DEFAULT_PREFS.volume;
audio.volume = initialPrefs.volume;
audio.muted = initialPrefs.muted;

export const usePlayerStore = create<PlayerState>((set, get) => {
  const persist = () => {
    const { volume, muted, shuffle, repeat } = get();
    savePrefs({ volume, muted, shuffle, repeat });
  };

  /** Останавливает воспроизведение и перематывает текущий трек в начало. */
  const stop = () => {
    loadToken++;
    switching = false;
    audio.pause();
    if (audio.getAttribute('src')) audio.currentTime = 0;
    set({ isPlaying: false, isLoading: false, currentTime: 0 });
  };

  const startPlayback = async (token: number) => {
    try {
      await audio.play();
    } catch (e) {
      if (token !== loadToken) return;
      const name = (e as { name?: string } | null)?.name;
      if (name === 'AbortError') return;
      if (name === 'NotAllowedError') {
        set({ isPlaying: false, isLoading: false });
        pushToast('Нажмите «Воспроизвести», чтобы начать', 'info');
        return;
      }
      handleError();
    }
  };

  /** Сбрасывает источник звука: индекс в очереди сменился, а играть текущему файлу уже нечем. */
  const clearSource = () => {
    audio.pause();
    releaseSrc(currentSrc);
    currentSrc = null;
    pendingSeek = null;
    audio.removeAttribute('src');
    audio.load();
  };

  /** Гость нажал на трек каталога: показываем приглашение войти, очередь остаётся на этом треке. */
  const requireLogin = (index: number, track: PlayerTrack) => {
    loadToken++;
    switching = false;
    clearSource();
    set({
      index,
      isLoading: false,
      isPlaying: false,
      currentTime: 0,
      duration: track.durationSec ?? 0,
    });
    showLoginPrompt();
  };

  const loadTrack = async (index: number, autoplay: boolean, resumeAt = 0) => {
    const track = get().queue[index];
    if (!track) return;
    if (track.source === 'remote' && useAuthStore.getState().status === 'guest') {
      requireLogin(index, track);
      return;
    }
    const token = ++loadToken;
    switching = true;
    set({
      index,
      isLoading: true,
      isPlaying: autoplay,
      currentTime: resumeAt,
      duration: track.durationSec ?? 0,
    });

    let url: string;
    try {
      url = await track.getSrc();
    } catch (e) {
      if (token === loadToken) {
        switching = false;
        if (track.source === 'remote' && isLoginRequired(e)) requireLogin(index, track);
        else handleError();
      }
      return;
    }
    const owned = track.source === 'local' && url.startsWith('blob:');
    if (token !== loadToken) {
      // пока читали файл, пользователь переключил трек
      releaseSrc({ url, owned });
      return;
    }

    const previous = currentSrc;
    currentSrc = { url, owned };
    pendingSeek = resumeAt > 0 ? resumeAt : null;
    audio.src = url;
    releaseSrc(previous);
    switching = false;

    if (get().isPlaying) await startPlayback(token);
    else set({ isLoading: false });
  };

  /** Ошибка воспроизведения: тост и переход к следующему треку. */
  function handleError() {
    pushToast('Не удалось воспроизвести трек', 'error');
    errorStreak++;
    const { index, queue, repeat } = get();
    if (errorStreak >= queue.length) {
      errorStreak = 0;
      stop();
      return;
    }
    const nextIdx = getNextIndex(index, queue.length, repeat === 'one' ? 'all' : repeat);
    if (nextIdx === null) {
      errorStreak = 0;
      stop();
      return;
    }
    void loadTrack(nextIdx, true);
  }

  const onEnded = () => {
    const { repeat, index, queue } = get();
    if (repeat === 'one') {
      audio.currentTime = 0;
      void startPlayback(loadToken);
      return;
    }
    const nextIdx = getNextIndex(index, queue.length, repeat);
    if (nextIdx === null) {
      stop();
    } else if (nextIdx === index) {
      audio.currentTime = 0;
      void startPlayback(loadToken);
    } else {
      void loadTrack(nextIdx, true);
    }
  };

  // ── события аудио-элемента ────────────────────────────────────────────────
  audio.addEventListener('timeupdate', () => {
    if (!switching) set({ currentTime: audio.currentTime });
  });
  const syncDuration = () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) set({ duration: audio.duration });
  };
  audio.addEventListener('durationchange', syncDuration);
  audio.addEventListener('loadedmetadata', syncDuration);
  audio.addEventListener('loadedmetadata', () => {
    // продолжаем с того места, где остановились до перезапроса ссылки
    if (pendingSeek === null) return;
    const to = pendingSeek;
    pendingSeek = null;
    try {
      audio.currentTime = to;
      set({ currentTime: to });
    } catch {
      /* позиция вне диапазона — играем с начала */
    }
  });
  audio.addEventListener('playing', () => {
    errorStreak = 0;
    remoteRecoveries = 0;
    set({ isLoading: false, isPlaying: true });
  });
  audio.addEventListener('waiting', () => {
    if (!switching) set({ isLoading: true });
  });
  audio.addEventListener('canplay', () => set({ isLoading: false }));
  audio.addEventListener('play', () => set({ isPlaying: true }));
  audio.addEventListener('pause', () => {
    if (!switching && !audio.ended) set({ isPlaying: false });
  });
  audio.addEventListener('ended', onEnded);
  audio.addEventListener('error', () => {
    // событие error срабатывает и при сбросе src — реагируем только на реальную ошибку
    if (!audio.getAttribute('src') || switching) return;
    // ссылка на поток каталога могла истечь (401 на очередной Range-запрос): берём новую
    // и продолжаем с той же позиции; повторная ошибка — обычная обработка
    const { queue, index, isPlaying } = get();
    const track = queue[index];
    if (track?.source === 'remote' && remoteRecoveries < 1) {
      remoteRecoveries++;
      track.invalidateSrc?.();
      void loadTrack(index, isPlaying, audio.currentTime);
      return;
    }
    handleError();
  });

  return {
    queue: [],
    unshuffled: null,
    index: -1,
    isPlaying: false,
    isLoading: false,
    currentTime: 0,
    duration: 0,
    volume: initialPrefs.volume,
    muted: initialPrefs.muted,
    shuffle: initialPrefs.shuffle,
    repeat: initialPrefs.repeat,

    playQueue: (tracks, startIndex = 0, opts) => {
      if (tracks.length === 0) return;
      const start = clamp(Math.trunc(startIndex), 0, tracks.length - 1);
      const shuffle = opts?.shuffle ?? get().shuffle;
      errorStreak = 0;
      if (shuffle) {
        const first = tracks[start] as PlayerTrack;
        const rest = tracks.filter((_, i) => i !== start);
        set({ queue: [first, ...shuffleArray(rest)], unshuffled: [...tracks], shuffle: true });
        persist();
        void loadTrack(0, true);
      } else {
        set({ queue: [...tracks], unshuffled: null, shuffle: false });
        persist();
        void loadTrack(start, true);
      }
    },

    play: () => {
      const { index, queue } = get();
      const track = queue[index];
      if (index < 0 || !track) return;
      if (!currentSrc) {
        void loadTrack(index, true);
        return;
      }
      // ссылка на поток каталога истекла, пока стояла пауза (US-13.5): новая ссылка, та же позиция
      if (track.isSrcFresh && !track.isSrcFresh()) {
        void loadTrack(index, true, audio.currentTime);
        return;
      }
      set({ isPlaying: true });
      void startPlayback(loadToken);
    },

    pause: () => {
      set({ isPlaying: false });
      audio.pause();
    },

    toggle: () => {
      const s = get();
      if (s.isPlaying) s.pause();
      else s.play();
    },

    next: () => {
      const { index, queue, repeat } = get();
      if (index < 0) return;
      const nextIdx = getNextIndex(index, queue.length, repeat);
      if (nextIdx === null) stop();
      else if (nextIdx === index) get().seek(0);
      else void loadTrack(nextIdx, true);
    },

    prev: () => {
      const { index, queue, repeat } = get();
      if (index < 0) return;
      if (audio.currentTime > PREV_RESTART_THRESHOLD_SEC) {
        get().seek(0);
        return;
      }
      const prevIdx = getPrevIndex(index, queue.length, repeat);
      if (prevIdx === index) get().seek(0);
      else void loadTrack(prevIdx, true);
    },

    seek: (sec) => {
      if (get().index < 0) return;
      const max =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : get().duration;
      const t = clamp(Number.isFinite(sec) ? sec : 0, 0, max > 0 ? max : Infinity);
      if (audio.getAttribute('src')) audio.currentTime = t;
      set({ currentTime: t });
    },

    seekBy: (delta) => get().seek(get().currentTime + delta),

    setVolume: (v) => {
      const volume = clamp(v, 0, 1);
      audio.volume = volume;
      if (volume > 0) lastAudibleVolume = volume;
      // ручное изменение громкости снимает mute
      if (get().muted && volume > 0) audio.muted = false;
      set({ volume, muted: volume > 0 ? false : get().muted });
      persist();
    },

    toggleMute: () => {
      const muted = !get().muted;
      audio.muted = muted;
      // включаем звук при нулевой громкости (ползунок выведен в 0): возвращаем последний ненулевой уровень
      if (!muted && get().volume === 0) {
        audio.volume = lastAudibleVolume;
        set({ muted, volume: lastAudibleVolume });
      } else {
        set({ muted });
      }
      persist();
    },

    toggleShuffle: () => {
      const { shuffle, queue, index, unshuffled } = get();
      const current = queue[index];
      if (!shuffle) {
        if (current) {
          const rest = queue.filter((_, i) => i !== index);
          set({
            shuffle: true,
            unshuffled: queue,
            queue: [current, ...shuffleArray(rest)],
            index: 0,
          });
        } else {
          set({ shuffle: true });
        }
      } else if (unshuffled) {
        const restored = current ? unshuffled.indexOf(current) : -1;
        set({
          shuffle: false,
          queue: unshuffled,
          unshuffled: null,
          index: current ? Math.max(0, restored) : -1,
        });
      } else {
        set({ shuffle: false });
      }
      persist();
    },

    cycleRepeat: () => {
      const order: RepeatMode[] = ['off', 'all', 'one'];
      const nextMode = order[(order.indexOf(get().repeat) + 1) % order.length] as RepeatMode;
      set({ repeat: nextMode });
      persist();
    },

    addToQueue: (tracks) => {
      const list = Array.isArray(tracks) ? tracks : [tracks];
      if (list.length === 0) return;
      const { queue, unshuffled } = get();
      const wasEmpty = queue.length === 0;
      set({
        queue: [...queue, ...list],
        unshuffled: unshuffled ? [...unshuffled, ...list] : null,
      });
      if (wasEmpty) void loadTrack(0, false);
    },

    playNext: (track) => {
      const { queue, unshuffled, index } = get();
      if (queue.length === 0) {
        get().addToQueue(track);
        return;
      }
      const q = [...queue];
      q.splice(index + 1, 0, track);
      let u = unshuffled;
      if (u) {
        const current = queue[index];
        const pos = current ? u.indexOf(current) : -1;
        u = [...u];
        u.splice(pos + 1, 0, track);
      }
      set({ queue: q, unshuffled: u });
    },

    removeFromQueue: (trackIds) => {
      const ids = new Set(trackIds);
      const { queue, unshuffled, index, repeat } = get();
      if (!queue.some((t) => ids.has(t.id))) return;
      const current = queue[index];
      const removingCurrent = !!current && ids.has(current.id);
      const newQueue = queue.filter((t) => !ids.has(t.id));
      const newUnshuffled = unshuffled ? unshuffled.filter((t) => !ids.has(t.id)) : null;

      if (!removingCurrent) {
        set({
          queue: newQueue,
          unshuffled: newUnshuffled,
          index: current ? newQueue.indexOf(current) : -1,
        });
        return;
      }

      // треки до текущего, которые остались, — новая позиция «следующего» трека
      const before = queue.slice(0, index).filter((t) => !ids.has(t.id)).length;
      if (newQueue.length === 0) {
        stop();
        releaseSrc(currentSrc);
        currentSrc = null;
        audio.removeAttribute('src');
        audio.load();
        set({ queue: [], unshuffled: null, index: -1, duration: 0 });
        return;
      }
      const wasPlaying = get().isPlaying;
      set({ queue: newQueue, unshuffled: newUnshuffled });
      if (before < newQueue.length) {
        void loadTrack(before, wasPlaying);
      } else if (repeat === 'all') {
        void loadTrack(0, wasPlaying);
      } else {
        // удалён последний играющий трек — останавливаемся на последнем оставшемся
        void loadTrack(newQueue.length - 1, false);
      }
    },
  };
});

export const selectCurrentTrack = (s: PlayerState): PlayerTrack | undefined => s.queue[s.index];
