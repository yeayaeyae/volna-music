import { LicenseLine } from '../catalog/LicenseLine';
import { ListenFullMenu, PreviewBadge } from '../catalog/PreviewBadge';
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { useDelayedUnmount } from '../../lib/motion';
import { usePlayerStore } from '../../player/playerStore';
import type { PlayerAccent } from '../../player/accent';
import { trackInitials } from '../../player/kinetic';
import type { PlayerTrack } from '../../player/types';
import { LikeButton } from '../library/LikeButton';
import { LyricsToggle } from './LyricsToggle';
import {
  NextButton,
  PlayButton,
  PrevButton,
  RepeatButton,
  SeekSlider,
  ShuffleButton,
  VolumeControl,
  useTimes,
} from './parts';

/** Время раскрытия/сворачивания карточки острова, мс (--t-island в CSS). */
export const ISLAND_MS = 450;

/** Круг с обложкой или инициалами трека; фон - акцент обложки. */
export function Disc({
  track,
  className = '',
}: {
  track: PlayerTrack | undefined;
  className?: string;
}) {
  return (
    <span className={`disc ${className}`.trim()} aria-hidden="true">
      {track?.coverThumbUrl || track?.coverUrl ? (
        <img
          src={track.coverThumbUrl ?? track.coverUrl}
          alt=""
          width={72}
          height={72}
          referrerPolicy="no-referrer"
          decoding="async"
          draggable={false}
        />
      ) : (
        <span>{track ? trackInitials(track.title) : '♪'}</span>
      )}
    </span>
  );
}

function Equalizer() {
  return (
    <span className="eq" aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

interface IslandProps {
  track: PlayerTrack | undefined;
  /** Раскрыта карточка. */
  open: boolean;
  /** Полноэкранный плеер открыт: остров под ним скрыт (но остаётся в DOM для возврата фокуса). */
  hidden: boolean;
  accent: PlayerAccent;
  onOpen: () => void;
  onClose: () => void;
  onOpenPlayer: (withLyrics: boolean) => void;
  openerRef: RefObject<HTMLButtonElement | null>;
  footerRef: RefObject<HTMLElement | null>;
}

/**
 * «Остров» - мини-плеер. Свёрнутый: круг, название, эквалайзер и кнопка паузы (на десктопе ещё
 * назад/вперёд). Тап по капсуле раскрывает карточку: прогресс, управление, громкость, «Текст»
 * и «Во весь экран». Все настоящие кнопки с aria-label; сам остров - landmark «Плеер».
 */
export function Island({
  track,
  open,
  hidden,
  accent,
  onOpen,
  onClose,
  onOpenPlayer,
  openerRef,
  footerRef,
}: IslandProps) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const trackId = track?.remote?.trackId;
  const cardMounted = useDelayedUnmount(open, ISLAND_MS);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { position, total } = useTimes();

  // при раскрытии фокус уходит внутрь карточки (капсула становится inert)
  useEffect(() => {
    if (open) closeRef.current?.focus({ preventScroll: true });
  }, [open]);

  const style = { '--p-accent': accent.accent, '--p-ink': accent.ink } as CSSProperties;

  return (
    <footer
      ref={footerRef}
      className={`mini-player island${open ? ' island--open' : ''}${hidden ? ' island--hidden' : ''}${isPlaying ? ' island--playing' : ''}`}
      aria-label="Плеер"
      style={style}
    >
      <div className="island__shell" aria-hidden="true" />
      <div className="island__clip">
        <div className="island__mini" aria-hidden={open || undefined} inert={open}>
          <button
            ref={openerRef}
            type="button"
            className="mini-player__track"
            aria-expanded={open}
            onClick={onOpen}
          >
            {/* доступное имя собирается из содержимого: действие + весь видимый текст (WCAG 2.5.3) */}
            <span className="visually-hidden">Развернуть плеер: </span>
            <Disc track={track} />
            <span className="mini-player__info">
              <span className="mini-player__title">{track?.title ?? 'Ничего не играет'}</span>
              <span className="mini-player__artist">{track ? track.artist : 'Выберите трек'}</span>
            </span>
            <Equalizer />
          </button>
          <div className="island__quick">
            <PrevButton className="island__side" />
            <PlayButton className="island__play" size={22} />
            <NextButton className="island__side" />
          </div>
        </div>

        {cardMounted && (
          <div className="island__card" aria-hidden={!open || undefined} inert={!open}>
            <div className="island__head">
              <Disc track={track} className="disc--lg" />
              <div className="island__head-text">
                <div className="island__card-title">{track?.title ?? 'Ничего не играет'}</div>
                <div className="island__card-artist">
                  {track ? track.artist : 'Выберите трек'}
                  {track?.remote?.isPreview && <PreviewBadge />}
                </div>
                {track && (
                  <LicenseLine
                    artist={track.artist}
                    license={track.remote?.license}
                    source={track.remote?.source}
                    sourceUrl={track.remote?.sourceUrl}
                    className="license-line--island"
                  />
                )}
              </div>
              {trackId !== undefined && <LikeButton trackId={trackId} title={track?.title} />}
              <button
                ref={closeRef}
                type="button"
                className="icon-btn island__round"
                aria-label="Свернуть мини-плеер"
                onClick={onClose}
              >
                <ChevronDown size={22} aria-hidden="true" />
              </button>
            </div>

            <div className="island__seek">
              <SeekSlider />
              <div className="island__times" aria-hidden="true">
                <span>{position}</span>
                <span>{total}</span>
              </div>
            </div>

            <div className="island__ctrls">
              <ShuffleButton />
              <PrevButton size={24} className="island__round island__round--lg" />
              <PlayButton large size={28} className="island__play island__play--lg" />
              <NextButton size={24} className="island__round island__round--lg" />
              <RepeatButton />
            </div>

            <div className="island__volume">
              <VolumeControl />
            </div>

            {track?.remote?.isPreview && <ListenFullMenu links={track.remote.listenLinks} />}

            <div className="island__pair">
              <LyricsToggle
                track={track}
                pressed={false}
                onToggle={() => onOpenPlayer(true)}
                variant="pill"
                size={18}
              />
              <button
                type="button"
                className="island__full"
                aria-haspopup="dialog"
                onClick={() => onOpenPlayer(false)}
              >
                Во весь экран
              </button>
            </div>
          </div>
        )}
      </div>
    </footer>
  );
}
