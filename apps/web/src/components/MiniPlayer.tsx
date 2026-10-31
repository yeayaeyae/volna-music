import { useCallback, useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../lib/motion';
import { useLikeStates } from '../library/likes';
import { usePlayerAccent } from '../player/accent';
import { selectCurrentTrack, usePlayerStore } from '../player/playerStore';
import { FullPlayer, PLAYER_MS, type Insets, type PlayerPhase } from './player/FullPlayer';
import { Island } from './player/Island';

/** Высота свёрнутого острова, px (--island-h в CSS): стартовая форма роста полноэкранного плеера. */
const ISLAND_HEIGHT = 68;

type Phase = 'closed' | PlayerPhase;

/**
 * «Остров» (мини-плеер; виден, как только есть текущий трек) и полноэкранный плеер. Состояния: остров свёрнут/раскрыт;
 * плеер закрыт/открыт/закрывается. Escape сначала закрывает плеер (его обрабатывает useModal),
 * потом раскрытый остров. Фокус: при открытии плеера - внутрь, при закрытии - на остров.
 */
export function MiniPlayer() {
  const track = usePlayerStore(selectCurrentTrack);
  const trackId = track?.remote?.trackId;
  // сердечко текущего трека может быть не в видимом списке: узнаём его состояние отдельно
  useLikeStates(trackId !== undefined ? [trackId] : []);
  const accent = usePlayerAccent(track?.coverThumbUrl ?? track?.coverUrl);

  const [islandOpen, setIslandOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>('closed');
  // панель «Текст» (караоке); при закрытии плеера сбрасывается
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [from, setFrom] = useState<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });
  const footerRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);

  const collapseIsland = useCallback(() => setIslandOpen(false), []);

  // карточка свернулась: фокус возвращается на капсулу (к моменту эффекта inert с неё уже снят)
  const wasOpen = useRef(false);
  useEffect(() => {
    if (islandOpen) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    if (phase === 'closed') openerRef.current?.focus({ preventScroll: true });
  }, [islandOpen, phase]);

  const openPlayer = useCallback((withLyrics: boolean) => {
    const rect = footerRef.current?.getBoundingClientRect();
    if (rect) {
      // форма-источник - свёрнутый остров: он прижат к низу, поэтому верх считаем от нижней границы
      setFrom({
        top: Math.max(0, rect.bottom - ISLAND_HEIGHT),
        right: Math.max(0, window.innerWidth - rect.right),
        bottom: Math.max(0, window.innerHeight - rect.bottom),
        left: Math.max(0, rect.left),
      });
    }
    setLyricsOpen(withLyrics);
    setIslandOpen(false);
    setPhase('open');
  }, []);

  const closePlayer = useCallback(() => setPhase('closing'), []);

  // плеер закрывается анимацией, потом размонтируется
  useEffect(() => {
    if (phase !== 'closing') return;
    const id = window.setTimeout(
      () => {
        setPhase('closed');
        setLyricsOpen(false);
      },
      prefersReducedMotion() ? 0 : PLAYER_MS + 40,
    );
    return () => window.clearTimeout(id);
  }, [phase]);

  // Escape закрывает раскрытый остров (когда плеер закрыт; открытый плеер забирает Escape у useModal)
  useEffect(() => {
    if (!islandOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) collapseIsland();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [islandOpen, collapseIsland]);

  return (
    <>
      {/* затемнение за раскрытым островом: тап сворачивает; клавиатуре служат кнопка и Escape */}
      <div
        className={`island-backdrop${islandOpen ? ' island-backdrop--show' : ''}`}
        aria-hidden="true"
        onClick={collapseIsland}
      />
      {/* пока ничего не играло, остров не показываем; он выезжает при первом запуске трека */}
      {(track || phase !== 'closed') && (
        <Island
          track={track}
          open={islandOpen}
          hidden={phase === 'open'}
          accent={accent}
          onOpen={() => setIslandOpen(true)}
          onClose={collapseIsland}
          onOpenPlayer={openPlayer}
          openerRef={openerRef}
          footerRef={footerRef}
        />
      )}
      {phase !== 'closed' && (
        <FullPlayer
          phase={phase}
          onClose={closePlayer}
          lyricsOpen={lyricsOpen}
          onLyricsOpenChange={setLyricsOpen}
          accent={accent}
          from={from}
          returnFocusRef={openerRef}
        />
      )}
    </>
  );
}
