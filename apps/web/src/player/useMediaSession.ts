import { useEffect } from 'react';
import { getAudio, selectCurrentTrack, usePlayerStore } from './playerStore';

const SEEK_STEP_SEC = 10;

/** Подключает Media Session API: метаданные, обложка, системные кнопки и перемотка. */
export function useMediaSession() {
  const track = usePlayerStore(selectCurrentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const duration = usePlayerStore((s) => s.duration);

  // метаданные + обложка
  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    if (!track) {
      navigator.mediaSession.metadata = null;
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album ?? '',
      artwork: track.coverUrl
        ? [{ src: track.coverUrl, sizes: '512x512' }]
        : [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
    });
  }, [track]);

  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = !track ? 'none' : isPlaying ? 'playing' : 'paused';
  }, [track, isPlaying]);

  // обработчики системных кнопок — один раз
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const st = () => usePlayerStore.getState();
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => st().play()],
      ['pause', () => st().pause()],
      ['previoustrack', () => st().prev()],
      ['nexttrack', () => st().next()],
      [
        'seekto',
        (d) => {
          if (typeof d.seekTime === 'number') st().seek(d.seekTime);
        },
      ],
      ['seekbackward', (d) => st().seekBy(-(d.seekOffset ?? SEEK_STEP_SEC))],
      ['seekforward', (d) => st().seekBy(d.seekOffset ?? SEEK_STEP_SEC)],
    ];
    for (const [action, handler] of handlers) {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* действие не поддерживается этим браузером */
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          ms.setActionHandler(action, null);
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  // позиция для ползунка на экране блокировки
  useEffect(() => {
    if (
      !('mediaSession' in navigator) ||
      typeof navigator.mediaSession.setPositionState !== 'function'
    )
      return;
    const audio = getAudio();
    const update = () => {
      const dur = usePlayerStore.getState().duration;
      if (!track || !(dur > 0)) return;
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          position: Math.min(audio.currentTime, dur),
          playbackRate: audio.playbackRate || 1,
        });
      } catch {
        /* некорректное состояние — пропускаем */
      }
    };
    update();
    audio.addEventListener('seeked', update);
    return () => audio.removeEventListener('seeked', update);
  }, [track, duration, isPlaying]);
}
