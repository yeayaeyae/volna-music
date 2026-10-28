import { ChevronDown } from 'lucide-react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '../TransitionLink';
import { useLikeStates } from '../../library/likes';
import { Linkified } from '../../lib/Linkified';
import { useTrackLyrics } from '../../lyrics/useTrackLyrics';
import { selectCurrentTrack, usePlayerStore } from '../../player/playerStore';
import { AddToPlaylistButton } from '../library/AddToPlaylistButton';
import { LikeButton } from '../library/LikeButton';
import { useModal } from '../useModal';
import { LyricsPanel } from './LyricsPanel';
import { LyricsToggle } from './LyricsToggle';
import {
  Cover,
  RepeatButton,
  SeekBar,
  ShuffleButton,
  TransportButtons,
  VolumeControl,
} from './parts';

/**
 * Полноэкранный плеер (оверлей). Закрывается кнопкой или клавишей Escape.
 * Панель «Текст» (караоке): на десктопе рядом с обложкой, на телефоне вместо неё.
 */
export function FullPlayer({
  onClose,
  lyricsOpen,
  onLyricsOpenChange,
}: {
  onClose: () => void;
  lyricsOpen: boolean;
  onLyricsOpenChange: (open: boolean) => void;
}) {
  const track = usePlayerStore(selectCurrentTrack);
  const trackId = track?.remote?.trackId;
  // сердечко текущего трека может быть не в видимом списке: узнаём его состояние отдельно
  useLikeStates(trackId !== undefined ? [trackId] : []);
  const closeRef = useRef<HTMLButtonElement>(null);
  useModal(onClose, closeRef);
  const { status, lyrics } = useTrackLyrics(track);
  // у следующего трека текста может не быть: тогда снова показываем обложку, а выбор пользователя помним
  const showLyrics = lyricsOpen && (status === 'ready' || status === 'loading');

  return createPortal(
    <div
      className="full-player"
      role="dialog"
      aria-modal="true"
      aria-label="Плеер"
      data-lyrics={showLyrics}
    >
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

      <div className="full-player__layout">
        <div className="full-player__stage">
          <Cover url={track?.coverUrl} className="cover--xl cover--flight" />
        </div>

        {showLyrics && <LyricsPanel key={track?.id} lyrics={lyrics} coverUrl={track?.coverUrl} />}

        <div className="full-player__console">
          <div className="full-player__meta">
            <div className="full-player__title">{track?.title ?? 'Ничего не играет'}</div>
            <div className="muted">
              {track?.remote?.artistSlug ? (
                <Link
                  to={`/artist/${encodeURIComponent(track.remote.artistSlug)}`}
                  onClick={onClose}
                >
                  {track.artist}
                </Link>
              ) : track ? (
                track.artist
              ) : (
                'Выберите трек'
              )}
            </div>
            {track?.album && (
              <div className="muted full-player__album">
                {track.remote?.albumId ? (
                  <Link to={`/album/${track.remote.albumId}`} onClick={onClose}>
                    {track.album}
                  </Link>
                ) : (
                  track.album
                )}
              </div>
            )}
            {(track?.remote?.license || track?.remote?.attribution) && (
              <p className="full-player__license muted">
                {track.remote.license && <span>Лицензия: {track.remote.license}. </span>}
                {track.remote.attribution && <Linkified text={track.remote.attribution} />}
              </p>
            )}
          </div>

          {track && (
            <div className="full-player__actions">
              {trackId !== undefined && (
                <>
                  <LikeButton trackId={trackId} title={track.title} size={24} />
                  <AddToPlaylistButton trackId={trackId} title={track.title} />
                </>
              )}
              <LyricsToggle
                track={track}
                pressed={showLyrics}
                onToggle={() => onLyricsOpenChange(!lyricsOpen)}
                size={24}
              />
            </div>
          )}

          <SeekBar />

          <div className="full-player__controls">
            <ShuffleButton />
            <TransportButtons large />
            <RepeatButton />
          </div>

          <div className="full-player__volume">
            <VolumeControl />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
