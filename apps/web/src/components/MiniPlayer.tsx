import { useCallback, useState } from 'react';
import { useLikeStates } from '../library/likes';
import { selectCurrentTrack, usePlayerStore } from '../player/playerStore';
import { LikeButton } from './library/LikeButton';
import { FullPlayer } from './player/FullPlayer';
import {
  Cover,
  RepeatButton,
  SeekBar,
  ShuffleButton,
  TransportButtons,
  VolumeControl,
} from './player/parts';

/** Мини-плеер: всегда виден; по нажатию на трек открывает полноэкранный плеер. */
export function MiniPlayer() {
  const track = usePlayerStore(selectCurrentTrack);
  const trackId = track?.remote?.trackId;
  // сердечко текущего трека может быть не в видимом списке: узнаём его состояние отдельно
  useLikeStates(trackId !== undefined ? [trackId] : []);
  const progress = usePlayerStore((s) => (s.duration > 0 ? (s.currentTime / s.duration) * 100 : 0));
  const [expanded, setExpanded] = useState(false);
  const close = useCallback(() => setExpanded(false), []);

  return (
    <footer className="mini-player" aria-label="Плеер">
      <div className="mini-player__bar" aria-hidden="true">
        <div className="mini-player__bar-fill" style={{ width: `${progress}%` }} />
      </div>

      <button
        type="button"
        className="mini-player__track"
        aria-haspopup="dialog"
        onClick={() => setExpanded(true)}
      >
        {/* доступное имя собирается из содержимого: действие + весь видимый текст (WCAG 2.5.3) */}
        <span className="visually-hidden">Открыть плеер: </span>
        <Cover url={track?.coverUrl} className="cover--sm" />
        <span className="mini-player__info">
          <span className="mini-player__title">{track?.title ?? 'Ничего не играет'}</span>
          <span className="mini-player__artist">{track ? track.artist : 'Выберите трек'}</span>
        </span>
      </button>

      <div className="mini-player__center">
        <div className="mini-player__buttons">
          {trackId !== undefined && <LikeButton trackId={trackId} title={track?.title} />}
          <span className="only-desktop">
            <ShuffleButton />
          </span>
          <TransportButtons />
          <span className="only-desktop">
            <RepeatButton />
          </span>
        </div>
        <div className="mini-player__seek only-desktop">
          <SeekBar />
        </div>
      </div>

      <div className="mini-player__side only-desktop">
        <VolumeControl />
      </div>

      {expanded && <FullPlayer onClose={close} />}
    </footer>
  );
}
