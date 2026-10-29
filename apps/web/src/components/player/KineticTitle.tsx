import { useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { formatTime } from '../../lib/format';
import { swipeSeekTarget, titleChunks } from '../../player/kinetic';
import { getAudio, usePlayerStore } from '../../player/playerStore';

const KEY_STEP_SEC = 5;

/**
 * Кинетическое название: каждый «кирпич» - строка из контура и заливки поверх. Заливкой управляет
 * FullPlayer (прогресс трека), здесь только разметка и перемотка: свайп по названию
 * (ширина = половина трека) и стрелки ←/→ (±5 с) на сфокусированном слайдере.
 * Текст названия для скринридера лежит в заголовке диалога, а слои рисуются через `data-text`.
 */
export function KineticTitle({ title }: { title: string }) {
  const chunks = useMemo(() => titleChunks(title), [title]);
  const seek = usePlayerStore((s) => s.seek);
  const duration = usePlayerStore((s) => s.duration);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const hasTrack = usePlayerStore((s) => s.index >= 0);
  const drag = useRef<{ x0: number; t0: number } | null>(null);
  const enabled = hasTrack && duration > 0;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!enabled) return;
    drag.current = { x0: e.clientX, t0: getAudio().currentTime };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const width = e.currentTarget.parentElement?.clientWidth || window.innerWidth;
    seek(swipeSeekTarget(d.t0, e.clientX - d.x0, width, duration));
  };
  const onPointerEnd = () => {
    drag.current = null;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!enabled) return;
    const t = getAudio().currentTime;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') seek(t + KEY_STEP_SEC);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') seek(t - KEY_STEP_SEC);
    else if (e.key === 'Home') seek(0);
    else if (e.key === 'End') seek(duration);
    else return;
    e.preventDefault();
  };

  const now = Math.min(currentTime, duration > 0 ? duration : 0);
  return (
    <div
      className="kt"
      role="slider"
      tabIndex={0}
      aria-label="Перемотка"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration) || 0}
      aria-valuenow={Math.round(now)}
      aria-valuetext={`${formatTime(now)} из ${formatTime(duration)}`}
      aria-disabled={!enabled || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
    >
      {chunks.map((c, i) => (
        <span key={`${i}:${c}`} className="kt__ln" aria-hidden="true">
          <span className="kt__o" data-text={c} />
          <span className="kt__f" data-text={c} />
        </span>
      ))}
    </div>
  );
}
