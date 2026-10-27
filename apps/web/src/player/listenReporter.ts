import { LISTEN_COUNT_THRESHOLD_SEC } from '@volna/shared';
import { postListen } from '../catalog/listen';
import { getAudio, usePlayerStore } from './playerStore';
import type { PlayContext, PlayerTrack } from './types';

/**
 * Отчёт о прослушивании: после 30 секунд ФАКТИЧЕСКОГО проигрывания трека каталога один раз на запуск
 * шлём POST /tracks/:id/listen. Считается только естественный ход времени между событиями timeupdate:
 * перемотка (скачок currentTime, событие seeking) в зачёт не идёт. Локальные файлы не отправляются.
 */

/** Между двумя timeupdate медиавремя не уходит дальше этого (в секундах при скорости 1×) — иначе это перемотка. */
const MAX_STEP_SEC = 3;

export interface ListenAudio {
  currentTime: number;
  playbackRate: number;
  paused: boolean;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface ListenReporterDeps {
  audio: ListenAudio;
  getTrack: () => PlayerTrack | undefined;
  send: (trackId: number, secondsPlayed: number, context: PlayContext) => void | Promise<void>;
  thresholdSec?: number;
}

export function createListenReporter({
  audio,
  getTrack,
  send,
  thresholdSec = LISTEN_COUNT_THRESHOLD_SEC,
}: ListenReporterDeps): () => void {
  let key: string | null = null;
  let played = 0;
  let last: number | null = null;
  let reported = false;

  const reset = (next: string | null) => {
    key = next;
    played = 0;
    last = null;
    reported = false;
  };

  const onTimeUpdate = () => {
    const track = getTrack();
    const id = track?.id ?? null;
    if (id !== key) reset(id);
    if (!track || track.source !== 'remote' || !track.remote) return;

    const now = audio.currentTime;
    if (audio.paused) {
      last = now;
      return;
    }
    if (last !== null) {
      const delta = now - last;
      const limit = MAX_STEP_SEC * Math.max(1, audio.playbackRate || 1);
      if (delta > 0 && delta <= limit) played += delta;
    }
    last = now;

    if (!reported && played >= thresholdSec) {
      reported = true; // один раз на запуск, даже если отправка не удастся
      void send(track.remote.trackId, Math.floor(played), track.remote.context);
    }
  };

  // после перемотки следующий замер — новая точка отсчёта, а не «проигранное время»
  const onSeeking = () => {
    last = null;
  };
  const onPause = () => {
    last = null;
  };
  // трек доигран (в том числе при repeat one): следующий запуск считается заново
  const onEnded = () => reset(null);

  audio.addEventListener('timeupdate', onTimeUpdate);
  audio.addEventListener('seeking', onSeeking);
  audio.addEventListener('pause', onPause);
  audio.addEventListener('ended', onEnded);
  return () => {
    audio.removeEventListener('timeupdate', onTimeUpdate);
    audio.removeEventListener('seeking', onSeeking);
    audio.removeEventListener('pause', onPause);
    audio.removeEventListener('ended', onEnded);
  };
}

/** Подключает отчёт к глобальному плееру. Вызывается один раз при старте приложения. */
export function startListenReporter(): () => void {
  return createListenReporter({
    audio: getAudio(),
    getTrack: () => {
      const { queue, index } = usePlayerStore.getState();
      return queue[index];
    },
    send: postListen,
  });
}
