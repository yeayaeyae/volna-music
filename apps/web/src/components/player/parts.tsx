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
    <span className="range-tip" style={{ left: `${tip.x}%` }} aria-hidden="true">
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

export function SeekBar() {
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
    <div className="seekbar">
      <span className="seekbar__time">{formatTime(value)}</span>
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
      <span className="seekbar__time">{formatTime(duration)}</span>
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

/** Громкость в поповере (узкие экраны): кнопка-динамик открывает вертикальный ползунок. */
export function VolumePopover() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const volume = usePlayerStore((s) => s.volume);
  const muted = usePlayerStore((s) => s.muted);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: globalThis.PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="volume-pop">
      <button
        type="button"
        className="icon-btn"
        aria-label="Регулятор громкости"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
      >
        <VolumeIcon level={muted ? 0 : volume} size={20} />
      </button>
      {open && (
        <div className="volume-pop__panel" role="group" aria-label="Громкость">
          <VolumeSlider vertical />
          <MuteButton size={18} />
        </div>
      )}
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
  const isLoading = usePlayerStore((s) => s.isLoading);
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
        className={`play-btn${large ? ' play-btn--large' : ''}${isLoading ? ' play-btn--loading' : isPlaying ? ' play-btn--playing' : ''}`}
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
