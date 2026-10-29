import { MicVocal } from 'lucide-react';
import { useTrackLyrics } from '../../lyrics/useTrackLyrics';
import type { PlayerTrack } from '../../player/types';

/**
 * Кнопка «Текст» (караоке). Активна, только когда у трека есть текст: пока он грузится или
 * его нет (404), кнопка неактивна. Состояние запроса кэшируется TanStack Query по id трека.
 *
 * `variant="pill"` - капсула с подписью (остров и кинетический плеер): без текста под словом
 * «Текст» появляется «Текста нет». `variant="icon"` (по умолчанию) - круглая кнопка-иконка.
 */
export function LyricsToggle({
  track,
  pressed,
  onToggle,
  size = 20,
  variant = 'icon',
  className = '',
}: {
  track: PlayerTrack | undefined;
  pressed: boolean;
  onToggle: () => void;
  size?: number;
  variant?: 'icon' | 'pill';
  className?: string;
}) {
  const { status } = useTrackLyrics(track);
  const ready = status === 'ready';
  const on = pressed && ready;
  const title = ready
    ? 'Текст песни'
    : status === 'loading'
      ? 'Ищем текст…'
      : 'Для этого трека нет текста';

  if (variant === 'pill') {
    const none = status === 'none' || status === 'idle';
    return (
      <button
        type="button"
        className={`txt-btn ${className}`.trim()}
        aria-pressed={on}
        aria-busy={status === 'loading' || undefined}
        aria-label={none ? 'Текст: текста нет' : undefined}
        title={title}
        disabled={!ready}
        onClick={onToggle}
      >
        <MicVocal size={size} aria-hidden="true" />
        <span className="txt-btn__text">
          <span>Текст</span>
          {none && <span className="txt-btn__note">Текста нет</span>}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className={`icon-btn${on ? ' icon-btn--active' : ''} ${className}`.trim()}
      aria-label="Текст"
      aria-pressed={on}
      aria-busy={status === 'loading' || undefined}
      title={title}
      disabled={!ready}
      onClick={onToggle}
    >
      <MicVocal size={size} aria-hidden="true" />
    </button>
  );
}
