import { ChevronDown } from 'lucide-react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { selectCurrentTrack, usePlayerStore } from '../../player/playerStore';
import { useModal } from '../useModal';
import {
  Cover,
  RepeatButton,
  SeekBar,
  ShuffleButton,
  TransportButtons,
  VolumeControl,
} from './parts';

/** Полноэкранный плеер (оверлей). Закрывается кнопкой или клавишей Escape. */
export function FullPlayer({ onClose }: { onClose: () => void }) {
  const track = usePlayerStore(selectCurrentTrack);
  const closeRef = useRef<HTMLButtonElement>(null);
  useModal(onClose, closeRef);

  return createPortal(
    <div className="full-player" role="dialog" aria-modal="true" aria-label="Плеер">
      <div className="full-player__top">
        <button
          ref={closeRef}
          type="button"
          className="icon-btn"
          aria-label="Свернуть плеер"
          onClick={onClose}
        >
          <ChevronDown size={28} aria-hidden="true" />
        </button>
        <span className="muted">Сейчас играет</span>
      </div>

      <Cover url={track?.coverUrl} className="cover--xl" />

      <div className="full-player__meta">
        <div className="full-player__title">{track?.title ?? 'Ничего не играет'}</div>
        <div className="muted">{track ? track.artist : 'Выберите трек'}</div>
        {track?.album && <div className="muted full-player__album">{track.album}</div>}
      </div>

      <SeekBar />

      <div className="full-player__controls">
        <ShuffleButton />
        <TransportButtons large />
        <RepeatButton />
      </div>

      <div className="full-player__volume">
        <VolumeControl />
      </div>
    </div>,
    document.body,
  );
}
