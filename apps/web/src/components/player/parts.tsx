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
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { formatTime } from '../../lib/format';
import { getAudio, usePlayerStore } from '../../player/playerStore';

/**
 * Обложка. `size` - собственный размер картинки в px (атрибуты width/height: место резервируется
 * заранее, без скачков раскладки); `eager` - только для первой обложки экрана, остальные ленивые.
 */
export function Cover({
  url,
  className = '',
  size = 160,
  eager = false,
}: {
  url?: string | undefined;
  className?: string;
  size?: number;
  eager?: boolean;
}) {
  return (
    <div className={`cover ${className}`}>
      {url ? (
        <img
          src={url}
          alt=""
          width={size}
          height={size}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
        />
      ) : (
        <Music className="cover__placeholder" aria-hidden="true" />
      )}
    </div>
  );
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Подсказка над ползунком под курсором: текст считается по доле ширины. Для касаний не показывается. */
function useRangeTip(format: (fraction: number) => string) {
  const [tip, setTip] = useState<{ x: number; text: string } | null>(null);
  return {
    tip,
    handlers: {
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'touch') return;
        const r = e.currentTarget.getBoundingClientRect();
        if (r.width <= 0) return;
        const f = clamp01((e.clientX - r.left) / r.width);
        setTip({ x: f * 100, text: format(f) });
      },
      onPointerLeave: () => setTip(null),
    },
  };
}

function RangeTip({ tip }: { tip: { x: number; text: string } | null }) {
  if (!tip) return null;
  return (
    <span
      className="range-tip"
      style={{ left: `clamp(1.5rem, ${tip.x}%, calc(100% - 1.5rem))` }}
      aria-hidden="true"
    >
      {tip.text}
    </span>
  );
}

/** Конец буферизованного участка вокруг текущей позиции (audio.buffered). */
function useBufferedEnd(): number {
  const [end, setEnd] = useState(0);
  useEffect(() => {
    const audio = getAudio();
    const update = () => {
      const b = audio.buffered;
      let e = 0;
      for (let i = 0; i < b.length; i++) {
        if (b.start(i) <= audio.currentTime + 0.5 && b.end(i) > e) e = b.end(i);
      }
      setEnd((prev) => (Math.abs(prev - e) < 0.25 ? prev : e));
    };
    const events = ['progress', 'loadedmetadata', 'seeked', 'emptied', 'timeupdate'] as const;
    for (const ev of events) audio.addEventListener(ev, update);
    update();
    return () => {
      for (const ev of events) audio.removeEventListener(ev, update);
    };
  }, []);
  return end;
}

/** Сам ползунок перемотки (input range): им пользуются полоска в острове и SeekBar. */
export function SeekSlider() {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const hasTrack = usePlayerStore((s) => s.index >= 0);
  const seek = usePlayerStore((s) => s.seek);
  const bufferedEnd = useBufferedEnd();

  const max = duration > 0 ? duration : 1;
  const value = Math.min(currentTime, max);
  const style = {
    '--fill': `${(value / max) * 100}%`,
    '--buf': `${(Math.min(Math.max(bufferedEnd, value), max) / max) * 100}%`,
  } as CSSProperties;
  const { tip, handlers } = useRangeTip((f) => formatTime(f * max));

  return (
    <div className="range-wrap" {...handlers}>
      <input
        className="range range--seek"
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
      <RangeTip tip={duration > 0 ? tip : null} />
    </div>
  );
}

/** Текущее время и длительность трека (для подписей под ползунком). */
export function useTimes(): { position: string; total: string } {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const max = duration > 0 ? duration : 1;
  return { position: formatTime(Math.min(currentTime, max)), total: formatTime(duration) };
}

export function SeekBar() {
  const { position, total } = useTimes();
  return (
    <div className="seekbar">
      <span className="seekbar__time">{position}</span>
      <SeekSlider />
      <span className="seekbar__time">{total}</span>
    </div>
  );
}

const VOLUME_STEP = 5;

function VolumeIcon({ level, size }: { level: number; size: number }) {
  const Icon = level === 0 ? VolumeX : level < 0.5 ? Volume1 : Volume2;
  return <Icon size={size} aria-hidden="true" />;
}

/** Ползунок громкости: заливка до thumb, подсказка с процентами, колесо и стрелки меняют на 5 %. */
function VolumeSlider({ vertical = false }: { vertical?: boolean }) {
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const wrapRef = useRef<HTMLDivElement>(null);
  const shown = muted ? 0 : volume;
  const style = { '--fill': `${shown * 100}%` } as CSSProperties;
  const { tip, handlers } = useRangeTip((f) => `${Math.round(f * 100)}%`);

  // колесо: слушатель не пассивный, чтобы страница под курсором не прокручивалась
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { volume: v, muted: m, setVolume: set } = usePlayerStore.getState();
      const cur = Math.round((m ? 0 : v) * 100);
      set((cur + (e.deltaY < 0 ? VOLUME_STEP : -VOLUME_STEP)) / 100);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const up = e.key === 'ArrowUp' || e.key === 'ArrowRight';
    const down = e.key === 'ArrowDown' || e.key === 'ArrowLeft';
    if (!up && !down) return;
    e.preventDefault();
    setVolume((Math.round(shown * 100) + (up ? VOLUME_STEP : -VOLUME_STEP)) / 100);
  }

  return (
    <div
      ref={wrapRef}
      className={`range-wrap range-wrap--volume${vertical ? ' range-wrap--vertical' : ''}`}
      {...(vertical ? {} : handlers)}
    >
      <input
        className={`range range--volume${vertical ? ' range--vertical' : ''}`}
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(shown * 100)}
        style={style}
        aria-label="Громкость"
        aria-valuetext={`${Math.round(shown * 100)}%`}
        {...(vertical && { 'aria-orientation': 'vertical' as const })}
        onKeyDown={onKeyDown}
        onChange={(e) => setVolume(Number(e.target.value) / 100)}
      />
      {!vertical && <RangeTip tip={tip} />}
    </div>
  );
}

function MuteButton({ size = 20 }: { size?: number }) {
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);
  const toggleMute = usePlayerStore((s) => s.toggleMute);
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={muted ? 'Включить звук' : 'Выключить звук'}
      aria-pressed={muted}
      onClick={toggleMute}
    >
      <VolumeIcon level={muted ? 0 : volume} size={size} />
    </button>
  );
}

export function VolumeControl() {
  return (
    <div className="volume">
      <MuteButton />
      <VolumeSlider />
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

export function PrevButton({ size = 20, className = '' }: { size?: number; className?: string }) {
  const hasTrack = usePlayerStore((s) => s.index >= 0);
  const prev = usePlayerStore((s) => s.prev);
  return (
    <button
      type="button"
      className={`icon-btn ${className}`.trim()}
      aria-label="Предыдущий трек"
      disabled={!hasTrack}
      onClick={prev}
    >
      <SkipBack size={size} aria-hidden="true" />
    </button>
  );
}

export function NextButton({ size = 20, className = '' }: { size?: number; className?: string }) {
  const hasTrack = usePlayerStore((s) => s.index >= 0);
  const next = usePlayerStore((s) => s.next);
  return (
    <button
      type="button"
      className={`icon-btn ${className}`.trim()}
      aria-label="Следующий трек"
      disabled={!hasTrack}
      onClick={next}
    >
      <SkipForward size={size} aria-hidden="true" />
    </button>
  );
}

export function PlayButton({
  size = 20,
  large = false,
  className = '',
}: {
  size?: number;
  large?: boolean;
  className?: string;
}) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const hasTrack = usePlayerStore((s) => s.index >= 0);
  const isLoading = usePlayerStore((s) => s.isLoading);
  const toggle = usePlayerStore((s) => s.toggle);
  return (
    <button
      type="button"
      className={`play-btn${large ? ' play-btn--large' : ''}${isLoading ? ' play-btn--loading' : isPlaying ? ' play-btn--playing' : ''} ${className}`.trim()}
      aria-label={isPlaying ? 'Пауза' : 'Воспроизвести'}
      aria-busy={isLoading || undefined}
      disabled={!hasTrack}
      onClick={toggle}
    >
      {/* обе иконки в DOM: при смене состояния они перетекают друг в друга (transform + opacity) */}
      <span className={`morph${isPlaying ? ' morph--on' : ''}`} aria-hidden="true">
        <Play className="morph__a" size={size} fill="currentColor" />
        <Pause className="morph__b" size={size} fill="currentColor" />
      </span>
    </button>
  );
}
