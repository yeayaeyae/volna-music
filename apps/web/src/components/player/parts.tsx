import {
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import { formatTime } from '../../lib/format';
import { usePlayerStore } from '../../player/playerStore';

export function Cover({ url, className = '' }: { url?: string; className?: string }) {
  return (
    <div className={`cover ${className}`}>
      {url ? (
        <img src={url} alt="" draggable={false} />
      ) : (
        <Music className="cover__placeholder" aria-hidden="true" />
      )}
    </div>
  );
}

export function SeekBar() {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const hasTrack = usePlayerStore((s) => s.index >= 0);
  const seek = usePlayerStore((s) => s.seek);

  const max = duration > 0 ? duration : 1;
  const value = Math.min(currentTime, max);
  const style = { '--fill': `${(value / max) * 100}%` } as CSSProperties;

  return (
    <div className="seekbar">
      <span className="seekbar__time">{formatTime(value)}</span>
      <input
        className="range"
        type="range"
        min={0}
        max={max}
        step={1}
        value={value}
        style={style}
        disabled={!hasTrack || !(duration > 0)}
        aria-label="Перемотка"
        aria-valuetext={`${formatTime(value)} из ${formatTime(duration)}`}
        onChange={(e) => seek(Number(e.target.value))}
      />
      <span className="seekbar__time">{formatTime(duration)}</span>
    </div>
  );
}

export function VolumeControl() {
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const toggleMute = usePlayerStore((s) => s.toggleMute);

  const shown = muted ? 0 : volume;
  const Icon = shown === 0 ? VolumeX : shown < 0.5 ? Volume1 : Volume2;
  const style = { '--fill': `${shown * 100}%` } as CSSProperties;

  return (
    <div className="volume">
      <button
        type="button"
        className="icon-btn"
        aria-label={muted ? 'Включить звук' : 'Выключить звук'}
        aria-pressed={muted}
        onClick={toggleMute}
      >
        <Icon size={20} aria-hidden="true" />
      </button>
      <input
        className="range"
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(shown * 100)}
        style={style}
        aria-label="Громкость"
        aria-valuetext={`${Math.round(shown * 100)}%`}
        onChange={(e) => setVolume(Number(e.target.value) / 100)}
      />
    </div>
  );
}

export function ShuffleButton() {
  const shuffle = usePlayerStore((s) => s.shuffle);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  return (
    <button
      type="button"
      className={`icon-btn${shuffle ? ' icon-btn--active' : ''}`}
      aria-label="Перемешать"
      aria-pressed={shuffle}
      onClick={toggleShuffle}
    >
      <Shuffle size={20} aria-hidden="true" />
    </button>
  );
}

const REPEAT_LABEL = {
  off: 'Повтор: выключен',
  all: 'Повтор: все треки',
  one: 'Повтор: один трек',
} as const;

export function RepeatButton() {
  const repeat = usePlayerStore((s) => s.repeat);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const Icon = repeat === 'one' ? Repeat1 : Repeat;
  return (
    <button
      type="button"
      className={`icon-btn${repeat !== 'off' ? ' icon-btn--active' : ''}`}
      aria-label={REPEAT_LABEL[repeat]}
      onClick={cycleRepeat}
    >
      <Icon size={20} aria-hidden="true" />
    </button>
  );
}

export function TransportButtons({ large = false }: { large?: boolean }) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const hasTrack = usePlayerStore((s) => s.index >= 0);
  const toggle = usePlayerStore((s) => s.toggle);
  const next = usePlayerStore((s) => s.next);
  const prev = usePlayerStore((s) => s.prev);
  const size = large ? 28 : 20;

  return (
    <>
      <button
        type="button"
        className="icon-btn"
        aria-label="Предыдущий трек"
        disabled={!hasTrack}
        onClick={prev}
      >
        <SkipBack size={size} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={`play-btn${large ? ' play-btn--large' : ''}`}
        aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
        disabled={!hasTrack}
        onClick={toggle}
      >
        {isPlaying ? (
          <Pause size={size} aria-hidden="true" />
        ) : (
          <Play size={size} aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Следующий трек"
        disabled={!hasTrack}
        onClick={next}
      >
        <SkipForward size={size} aria-hidden="true" />
      </button>
    </>
  );
}
