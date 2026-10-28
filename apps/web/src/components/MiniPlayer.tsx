import { useCallback, useState } from 'react';
import { runStateTransition } from '../lib/viewTransition';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useLikeStates } from '../library/likes';
import { selectCurrentTrack, usePlayerStore } from '../player/playerStore';
import { LikeButton } from './library/LikeButton';
import { FullPlayer } from './player/FullPlayer';
import { LyricsToggle } from './player/LyricsToggle';
import {
  Cover,
  RepeatButton,
  SeekBar,
  ShuffleButton,
  TransportButtons,
  VolumeControl,
  VolumePopover,
} from './player/parts';

/** Мини-плеер: всегда виден; по нажатию на трек открывает полноэкранный плеер. */
export function MiniPlayer() {
  const track = usePlayerStore(selectCurrentTrack);
  const trackId = track?.remote?.trackId;
  // сердечко текущего трека может быть не в видимом списке: узнаём его состояние отдельно
  useLikeStates(trackId !== undefined ? [trackId] : []);
  const progress = usePlayerStore((s) => (s.duration > 0 ? (s.currentTime / s.duration) * 100 : 0));
  const [expanded, setExpanded] = useState(false);
  // панель «Текст» в полноэкранном плеере; при сворачивании сбрасывается
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const wide = useMediaQuery('(min-width: 721px)');
  const close = useCallback(
    () =>
      runStateTransition(() => {
        setExpanded(false);
        setLyricsOpen(false);
      }, 'player'),
    [],
  );
  const openLyrics = () =>
    runStateTransition(() => {
      setLyricsOpen(true);
      setExpanded(true);
    }, 'player');

  return (
    <footer className="mini-player" aria-label="Плеер">
      <div className="mini-player__bar" aria-hidden="true">
        <div className="mini-player__bar-fill" style={{ transform: `scaleX(${progress / 100})` }} />
      </div>

      <button
        type="button"
        className="mini-player__track"
        aria-haspopup="dialog"
        onClick={() => runStateTransition(() => setExpanded(true), 'player')}
      >
        {/* доступное имя собирается из содержимого: действие + весь видимый текст (WCAG 2.5.3) */}
        <span className="visually-hidden">Открыть плеер: </span>
        <Cover url={track?.coverUrl} className={`cover--sm${expanded ? '' : ' cover--flight'}`} />
        <span className="mini-player__info">
          <span className="mini-player__title">{track?.title ?? 'Ничего не играет'}</span>
          <span className="mini-player__artist">{track ? track.artist : 'Выберите трек'}</span>
        </span>
      </button>

      <div className="mini-player__center">
        <div className="mini-player__buttons">
          {trackId !== undefined && <LikeButton trackId={trackId} title={track?.title} />}
          {/* телефон: места мало, кнопка появляется только если у трека есть текст */}
          {!wide && (
            <LyricsToggle track={track} pressed={lyricsOpen} onToggle={openLyrics} hideWhenEmpty />
          )}
          <span className="only-desktop">
            <ShuffleButton />
          </span>
          <TransportButtons />
          {/* узкие экраны: громкость в поповере; на телефонах — аппаратные кнопки и полный плеер */}
          <span className="only-narrow">
            <VolumePopover />
          </span>
          <span className="only-desktop">
            <RepeatButton />
          </span>
        </div>
        <div className="mini-player__seek only-desktop">
          <SeekBar />
        </div>
      </div>

      <div className="mini-player__side only-desktop">
        {wide && <LyricsToggle track={track} pressed={lyricsOpen} onToggle={openLyrics} />}
        <VolumeControl />
      </div>

      {expanded && (
        <FullPlayer onClose={close} lyricsOpen={lyricsOpen} onLyricsOpenChange={setLyricsOpen} />
      )}
    </footer>
  );
}
