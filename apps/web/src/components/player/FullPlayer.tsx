import { LicenseLine } from '../catalog/LicenseLine';
import { ListenFullMenu, PreviewBadge } from '../catalog/PreviewBadge';
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Link } from '../TransitionLink';
import { useLikeStates } from '../../library/likes';
import { formatTime } from '../../lib/format';
import { Linkified } from '../../lib/Linkified';
import { prefersReducedMotion } from '../../lib/motion';
import { useTrackLyrics } from '../../lyrics/useTrackLyrics';
import { INK_DARK, INK_LIGHT, type PlayerAccent } from '../../player/accent';
import { chunkFill, clamp01 } from '../../player/kinetic';
import { getAudio, selectCurrentTrack, usePlayerStore } from '../../player/playerStore';
import { AddToPlaylistButton } from '../library/AddToPlaylistButton';
import { LikeButton } from '../library/LikeButton';
import { useModal } from '../useModal';
import { Karaoke } from './Karaoke';
import { KineticTitle } from './KineticTitle';
import { LyricsToggle } from './LyricsToggle';
import {
  NextButton,
  PlayButton,
  PrevButton,
  RepeatButton,
  ShuffleButton,
  VolumeControl,
} from './parts';

/** Отступы прямоугольника острова от краёв окна, px: из него плеер «вырастает» через clip-path. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Длительность раскрытия/закрытия плеера, мс (--t-player в CSS). */
export const PLAYER_MS = 520;

export type PlayerPhase = 'open' | 'closing';

/** Модальное поведение живёт, только пока плеер открыт: при закрытии фокус сразу уходит на остров. */
function ModalGuard({
  onClose,
  initialFocus,
  returnFocus,
}: {
  onClose: () => void;
  initialFocus: RefObject<HTMLElement | null>;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  useModal(onClose, initialFocus, returnFocus);
  return null;
}

/**
 * Полноэкранный плеер «Сейчас играет»: фон - акцент обложки, кинетическое название (контур + заливка
 * по прогрессу, свайп = перемотка) или караоке по кнопке «Текст». Растёт из прямоугольника острова.
 * Закрывается кнопкой, Escape или переходом по ссылке на артиста/альбом.
 */
export function FullPlayer({
  phase,
  onClose,
  lyricsOpen,
  onLyricsOpenChange,
  accent,
  from,
  returnFocusRef,
}: {
  phase: PlayerPhase;
  onClose: () => void;
  lyricsOpen: boolean;
  onLyricsOpenChange: (open: boolean) => void;
  accent: PlayerAccent;
  from: Insets;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const track = usePlayerStore(selectCurrentTrack);
  const trackId = track?.remote?.trackId;
  // сердечко текущего трека может быть не в видимом списке: узнаём его состояние отдельно
  useLikeStates(trackId !== undefined ? [trackId] : []);
  const closing = phase === 'closing';
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const { status, lyrics } = useTrackLyrics(track);
  // у следующего трека текста может не быть: тогда снова кинетика, а выбор пользователя помним
  const showLyrics = lyricsOpen && (status === 'ready' || status === 'loading');
  const title = track?.title ?? 'Ничего не играет';

  // рост из острова: сначала кадр с формой острова, затем полный размер (transition clip-path)
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    let r2 = 0;
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => setArmed(true));
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, []);
  const shown = armed && !closing;

  // анимация раскрытия закончилась: содержимое полностью непрозрачно (на это опираются проверки контраста)
  const [settledFlag, setSettledFlag] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const id = window.setTimeout(
      () => setSettledFlag(true),
      prefersReducedMotion() ? 0 : PLAYER_MS + 200,
    );
    return () => window.clearTimeout(id);
  }, [shown]);
  const settled = settledFlag && shown;

  // заливка названия по прогрессу трека, каждый кадр, без перерисовок React
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const audio = getAudio();
    let raf = 0;
    let lastP = -1;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const known = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      const dur = known || usePlayerStore.getState().duration;
      const p = dur > 0 ? clamp01(audio.currentTime / dur) : 0;
      if (p === lastP) return;
      lastP = p;
      const lines = root.querySelectorAll<HTMLElement>('.kt__f');
      lines.forEach((el, i) => {
        el.style.width = `${chunkFill(p, lines.length, i) * 100}%`;
      });
      const mini = root.querySelector<HTMLElement>('.kmini__f');
      if (mini) mini.style.width = `${p * 100}%`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [track?.id, title, showLyrics]);

  const style = {
    '--p-accent': accent.accent,
    '--p-ink': accent.ink,
    '--p-on-ink': accent.ink === INK_DARK ? INK_LIGHT : INK_DARK,
    '--from-t': `${from.top}px`,
    '--from-r': `${from.right}px`,
    '--from-b': `${from.bottom}px`,
    '--from-l': `${from.left}px`,
  } as CSSProperties;

  const artist = track?.remote?.artistSlug ? (
    <Link to={`/artist/${encodeURIComponent(track.remote.artistSlug)}`} onClick={onClose}>
      {track.artist}
    </Link>
  ) : track ? (
    track.artist
  ) : (
    'Выберите трек'
  );

  return createPortal(
    <div
      ref={rootRef}
      className="full-player"
      role="dialog"
      aria-modal="true"
      aria-label="Плеер"
      aria-hidden={closing || undefined}
      data-lyrics={showLyrics}
      data-shown={shown}
      data-settled={settled}
      style={style}
    >
      {/* после первого кадра роста: в скрытый (visibility) элемент фокус не поставить */}
      {shown && !closing && (
        <ModalGuard onClose={onClose} initialFocus={closeRef} returnFocus={returnFocusRef} />
      )}
      {/* настоящий текст названия: слои кинетики рисуются через data-text и скринридеру не нужны */}
      <h2 className="full-player__title visually-hidden">{title}</h2>

      <div className="kp__top">
        <button
          ref={closeRef}
          type="button"
          className="kp__ghost"
          aria-label="Свернуть плеер"
          onClick={onClose}
        >
          <ChevronDown size={24} aria-hidden="true" />
        </button>
        <Clock />
        {trackId !== undefined ? (
          <LikeButton trackId={trackId} title={track?.title} className="kp__ghost kp__like" />
        ) : (
          <span className="kp__ghost kp__ghost--empty" aria-hidden="true" />
        )}
      </div>

      <div className="kp__stage">
        <div className="kp__kinetic" aria-hidden={showLyrics || undefined} inert={showLyrics}>
          <KineticTitle title={title} />
          <p className="kp__artist">
            {artist}
            {track?.remote?.isPreview && <PreviewBadge />}
          </p>
          {track?.remote?.isPreview && <ListenFullMenu links={track.remote.listenLinks} />}
          {track && (
            <LicenseLine
              artist={track.artist}
              license={track.remote?.license}
              source={track.remote?.source}
              sourceUrl={track.remote?.sourceUrl}
            />
          )}
          {track?.album && (
            <p className="kp__meta full-player__album">
              {track.remote?.albumId ? (
                <Link to={`/album/${track.remote.albumId}`} onClick={onClose}>
                  {track.album}
                </Link>
              ) : (
                track.album
              )}
            </p>
          )}
          {(track?.remote?.license || track?.remote?.attribution) && (
            <p className="kp__meta full-player__license">
              {track.remote.license && <span>Лицензия: {track.remote.license}. </span>}
              {track.remote.attribution && <Linkified text={track.remote.attribution} />}
            </p>
          )}
          <p className="kp__hint">Проведите по названию, чтобы перемотать</p>
        </div>

        <div className="kp__karaoke" aria-hidden={!showLyrics || undefined} inert={!showLyrics}>
          {showLyrics && (
            <Karaoke
              key={track?.id}
              lyrics={status === 'ready' ? lyrics : null}
              title={title}
              artist={artist}
            />
          )}
        </div>
      </div>

      <div className="kp__extras">
        <ShuffleButton />
        <RepeatButton />
        {track && trackId !== undefined && (
          <AddToPlaylistButton trackId={trackId} title={track.title} />
        )}
        <div className="kp__volume">
          <VolumeControl />
        </div>
      </div>

      <div className="kp__capsule">
        <LyricsToggle
          track={track}
          pressed={showLyrics}
          onToggle={() => onLyricsOpenChange(!lyricsOpen)}
          variant="pill"
          size={18}
        />
        <PrevButton size={24} className="kp__ic" />
        <PlayButton large size={28} className="kp__play" />
        <NextButton size={24} className="kp__ic" />
      </div>
    </div>,
    document.body,
  );
}

/** Таймкод «0:39 / 3:05» (моноширинный). */
function Clock() {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  return (
    <div className="kp__clock">
      {formatTime(Math.min(currentTime, duration > 0 ? duration : currentTime))} /{' '}
      {formatTime(duration)}
    </div>
  );
}
