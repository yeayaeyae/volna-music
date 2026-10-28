import { MicVocal } from 'lucide-react';
import { useTrackLyrics } from '../../lyrics/useTrackLyrics';
import type { PlayerTrack } from '../../player/types';

/**
 * Кнопка «Текст» (караоке). Активна, только когда у трека есть текст: пока он грузится или
 * его нет (404), кнопка неактивна. Состояние запроса кэшируется TanStack Query по id трека.
 *
 * `hideWhenEmpty` - для тесного мини-плеера на телефоне: без текста кнопка не занимает место.
 */
export function LyricsToggle({
  track,
  pressed,
  onToggle,
  size = 20,
  hideWhenEmpty = false,
}: {
  track: PlayerTrack | undefined;
  pressed: boolean;
  onToggle: () => void;
  size?: number;
  hideWhenEmpty?: boolean;
}) {
  const { status } = useTrackLyrics(track);
  const ready = status === 'ready';
  if (hideWhenEmpty && !ready) return null;
  const on = pressed && ready;
  return (
    <button
      type="button"
      className={`icon-btn${on ? ' icon-btn--active' : ''}`}
      aria-label="Текст"
      aria-pressed={on}
      aria-busy={status === 'loading' || undefined}
      title={ready ? 'Текст песни' : status === 'loading' ? 'Ищем текст…' : 'Для этого трека нет текста'}
      disabled={!ready}
      onClick={onToggle}
    >
      <MicVocal size={size} aria-hidden="true" />
    </button>
  );
}
