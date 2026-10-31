import type { TrackDto } from '@volna/shared';
import { ChevronLeft, ChevronRight, Pause, Play, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { artistLine } from '../../catalog/playerTrack';
import { playCatalogTracks } from '../../catalog/playback';
import { useCoverColor } from '../../lib/dominantColor';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { Cover } from '../player/parts';
import { Link } from '../TransitionLink';

export const CAROUSEL_INTERVAL_MS = 6000;
const SWIPE_PX = 40;

/**
 * Выбор новинок для карусели: по одному треку каждого артиста (главного), чтобы слайды были разными.
 * Если артистов меньше `min`, добираем остальными треками в порядке выдачи.
 */
export function pickReleases(tracks: readonly TrackDto[], max = 5, min = 3): TrackDto[] {
  const picked: TrackDto[] = [];
  const artists = new Set<number>();
  for (const t of tracks) {
    const id = (t.artists.find((a) => a.role === 'main') ?? t.artists[0])?.id ?? -t.id;
    if (artists.has(id)) continue;
    artists.add(id);
    picked.push(t);
    if (picked.length === max) return picked;
  }
  for (const t of tracks) {
    if (picked.length >= Math.min(min, tracks.length)) break;
    if (!picked.includes(t)) picked.push(t);
  }
  return picked;
}

function Slide({
  track,
  index,
  total,
  active,
  onPlay,
}: {
  track: TrackDto;
  index: number;
  total: number;
  active: boolean;
  onPlay: () => void;
}) {
  const color = useCoverColor(track.coverUrl);
  const style = { '--hero': color ?? 'var(--accent)' } as CSSProperties;
  const main = track.artists[0];
  return (
    <div
      className="feature hero carousel__slide"
      role="group"
      aria-roledescription="slide"
      aria-label={`${index + 1} из ${total}`}
      style={style}
      aria-hidden={!active || undefined}
      inert={!active}
    >
      <Cover
        url={track.coverUrl ?? undefined}
        className="feature__cover"
        size={600}
        eager={index === 0}
      />
      <div className="feature__body">
        <p className="entity__kind">
          <Sparkles size={14} aria-hidden="true" /> Новинка
        </p>
        <h3 className="feature__title">{track.title}</h3>
        <p className="feature__sub">
          {main ? (
            <Link to={`/artist/${encodeURIComponent(main.slug)}`}>{artistLine(track)}</Link>
          ) : (
            artistLine(track)
          )}
        </p>
        <button
          type="button"
          className="play-btn play-btn--large feature__play"
          aria-label={`Слушать новинку: ${track.title}`}
          onClick={onPlay}
        >
          <Play size={28} fill="currentColor" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * Карусель новинок: автопрокрутка раз в ~6 с (пауза при наведении и фокусе, кнопка паузы),
 * стрелки, точки, свайп. С prefers-reduced-motion автопрокрутки нет.
 */
export function FeaturedCarousel({ tracks }: { tracks: TrackDto[] }) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [index, setIndex] = useState(0);
  const [userPaused, setUserPaused] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const swipeStart = useRef<number | null>(null);
  const count = tracks.length;
  const current = Math.min(index, Math.max(count - 1, 0));
  const auto = count > 1 && !reduced && !userPaused && !hover && !focus;

  useEffect(() => {
    if (!auto) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % count), CAROUSEL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [auto, count, current]);

  if (count === 0) return null;

  const go = (i: number) => setIndex(((i % count) + count) % count);
  const onDown = (e: PointerEvent) => {
    swipeStart.current = e.clientX;
  };
  const onUp = (e: PointerEvent) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (start === null) return;
    const dx = e.clientX - start;
    if (Math.abs(dx) >= SWIPE_PX) go(current + (dx < 0 ? 1 : -1));
  };

  return (
    <section
      className="carousel"
      aria-roledescription="carousel"
      aria-label="Новинки"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false);
      }}
    >
      <div
        className="carousel__viewport"
        onPointerDown={onDown}
        onPointerUp={onUp}
        onPointerCancel={() => (swipeStart.current = null)}
      >
        <div
          className="carousel__track"
          style={{ transform: `translateX(${-current * 100}%)` }}
          aria-live={auto ? 'off' : 'polite'}
        >
          {tracks.map((t, i) => (
            <Slide
              key={t.id}
              track={t}
              index={i}
              total={count}
              active={i === current}
              onPlay={() => playCatalogTracks(tracks, i, 'home')}
            />
          ))}
        </div>
      </div>

      {count > 1 && (
        <div className="carousel__controls">
          <button
            type="button"
            className="icon-btn icon-btn--sm carousel__step"
            aria-label="Предыдущая новинка"
            onClick={() => go(current - 1)}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <div className="carousel__dots">
            {tracks.map((t, i) => (
              <button
                key={t.id}
                type="button"
                className="carousel__dot"
                aria-label={`Новинка ${i + 1} из ${count}`}
                aria-current={i === current ? 'true' : undefined}
                onClick={() => go(i)}
              />
            ))}
          </div>
          <button
            type="button"
            className="icon-btn icon-btn--sm carousel__step"
            aria-label="Следующая новинка"
            onClick={() => go(current + 1)}
          >
            <ChevronRight size={20} aria-hidden="true" />
          </button>
          {!reduced && (
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              aria-label={userPaused ? 'Включить автопрокрутку' : 'Остановить автопрокрутку'}
              aria-pressed={userPaused}
              onClick={() => setUserPaused((v) => !v)}
            >
              {userPaused ? (
                <Play size={16} aria-hidden="true" />
              ) : (
                <Pause size={16} aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
