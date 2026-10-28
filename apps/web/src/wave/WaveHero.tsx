import { Pause, Play } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../auth/useAuth';
import { usePlayerStore } from '../player/playerStore';
import { isWaveTrack, startWave } from './waveSession';

const WIDTH = 1200;
const HEIGHT = 120;

/** Путь синусоиды: `periods` целых периодов на ширину, поэтому сдвиг на половину удвоенной ширины бесшовный. */
function wavePath(amp: number, periods: number, phase: number): string {
  const steps = 96;
  let d = '';
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * WIDTH * 2;
    const y = HEIGHT / 2 + Math.sin((x / WIDTH) * Math.PI * periods + phase) * amp;
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}

const LAYERS = [
  { amp: 34, periods: 2, phase: 0, className: 'wave-hero__layer--a' },
  { amp: 26, periods: 3, phase: 1.7, className: 'wave-hero__layer--b' },
  { amp: 18, periods: 4, phase: 3.1, className: 'wave-hero__layer--c' },
].map((l) => ({ ...l, d: wavePath(l.amp, l.periods, l.phase) }));

/**
 * Первый блок главной: «Моя волна». Волна из SVG движется, пока играет очередь волны.
 * Движение только на transform; при prefers-reduced-motion CSS отключает анимацию.
 */
export function WaveHero() {
  const { status } = useAuth();
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const active = usePlayerStore((s) => isWaveTrack(s));
  const playing = usePlayerStore((s) => s.isPlaying);
  const toggle = usePlayerStore((s) => s.toggle);
  const live = active && playing;

  async function onClick() {
    if (active) {
      toggle();
      return;
    }
    // каталог играет только для вошедших: гость идёт на вход и возвращается на главную
    if (status === 'guest') {
      navigate('/login', { state: { from: '/' } });
      return;
    }
    setStarting(true);
    await startWave();
    setStarting(false);
  }

  const label = active
    ? playing
      ? 'Поставить волну на паузу'
      : 'Продолжить волну'
    : 'Запустить волну';

  return (
    <section className={`wave-hero${live ? ' wave-hero--live' : ''}`} aria-labelledby="home-wave">
      <div className="wave-hero__waves" aria-hidden="true">
        {LAYERS.map((l) => (
          <svg
            key={l.className}
            className={`wave-hero__layer ${l.className}`}
            viewBox={`0 0 ${WIDTH * 2} ${HEIGHT}`}
            preserveAspectRatio="none"
          >
            <path d={l.d} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          </svg>
        ))}
      </div>
      <div className="wave-hero__body">
        <p className="entity__kind">Персональное</p>
        <h2 id="home-wave" className="wave-hero__title">
          Моя волна
        </h2>
        <p className="wave-hero__sub">
          Бесконечная подборка из популярного и новинок. Нажмите и слушайте, не выбирая.
        </p>
      </div>
      <button
        type="button"
        className={`play-btn play-btn--large wave-hero__play${starting ? ' play-btn--loading' : live ? ' play-btn--playing' : ''}`}
        aria-label={label}
        aria-busy={starting || undefined}
        disabled={starting}
        onClick={() => void onClick()}
      >
        {live ? (
          <Pause size={30} fill="currentColor" aria-hidden="true" />
        ) : (
          <Play size={30} fill="currentColor" aria-hidden="true" />
        )}
      </button>
    </section>
  );
}
