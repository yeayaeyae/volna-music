import { Play, Rocket, Search, Maximize, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { playCatalogTracks } from '../catalog/playback';
import { Cover } from '../components/player/parts';
import { LikeButton } from '../components/library/LikeButton';
import { useMediaQuery } from '../lib/useMediaQuery';
import { usePlayerStore } from '../player/playerStore';
import { pushToast } from '../toast/toastStore';
import { fetchTracksByIds } from './api';
import { brightestIndex, planRoute, searchStars } from './logic';
import { GalaxyRenderer } from './renderer';
import type { GalaxyData, GalaxyLayout } from './types';

const FLIGHT_LENGTH = 20;
const WHEN = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });

interface Props {
  data: GalaxyData;
  layout: GalaxyLayout;
  phone: boolean;
}

export function GalaxySky({ data, layout, phone }: Props) {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rendererRef = useRef<GalaxyRenderer | null>(null);
  const [selected, setSelected] = useState(-1);
  const [query, setQuery] = useState('');
  const [flying, setFlying] = useState(false);
  const [busy, setBusy] = useState(false);
  const flightIdsRef = useRef<Set<number>>(new Set());

  const results = useMemo(() => searchStars(data.stars, query), [data.stars, query]);
  const selectedStar = selected >= 0 ? data.stars[selected] : undefined;

  const starIndexById = useMemo(
    () => new Map(data.stars.map((s, i) => [s.trackId, i])),
    [data.stars],
  );

  function select(i: number) {
    setSelected(i);
    const r = rendererRef.current;
    if (r) {
      r.selected = i;
      r.invalidate();
    }
  }

  useEffect(() => {
    const canvas = canvasRef.current!;
    const wrap = wrapRef.current!;
    const r = new GalaxyRenderer(canvas, data, layout, {
      reducedMotion: reduced,
      phone,
      onSelect: select,
    });
    rendererRef.current = r;
    const ro = new ResizeObserver(() => {
      const b = wrap.getBoundingClientRect();
      r.resize(b.width, b.height);
    });
    ro.observe(wrap);
    const b = wrap.getBoundingClientRect();
    r.resize(b.width, b.height);
    r.fit(false);

    // жесты: панорама одним пальцем/мышью, pinch двумя
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0;
    let pinch = 0;
    const local = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      moved = 0;
      pinch = 0;
    };
    const move = (e: PointerEvent) => {
      const prev = pts.get(e.pointerId);
      if (!prev) {
        if (e.pointerType === 'mouse') {
          const p = local(e);
          const i = r.hitTest(p.x, p.y, false);
          r.setHover(i);
          canvas.style.cursor = i >= 0 ? 'pointer' : 'grab';
        }
        return;
      }
      const cur = local(e);
      pts.set(e.pointerId, cur);
      if (pts.size === 1) {
        moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
        r.panBy(cur.x - prev.x, cur.y - prev.y);
      } else if (pts.size === 2) {
        const [p, q] = [...pts.values()] as [{ x: number; y: number }, { x: number; y: number }];
        const dist = Math.hypot(p.x - q.x, p.y - q.y);
        if (pinch > 0) r.zoomAt(dist / pinch, (p.x + q.x) / 2, (p.y + q.y) / 2);
        pinch = dist;
        moved = 99;
      }
    };
    const up = (e: PointerEvent) => {
      const had = pts.delete(e.pointerId);
      pinch = 0;
      if (had && pts.size === 0 && moved < 6 && e.type === 'pointerup') {
        const p = local(e);
        const i = r.hitTest(p.x, p.y, e.pointerType !== 'mouse');
        select(i);
      }
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = {
        x: e.clientX - canvas.getBoundingClientRect().left,
        y: e.clientY - canvas.getBoundingClientRect().top,
      };
      r.zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y);
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    const leave = () => r.setHover(-1);
    canvas.addEventListener('pointerleave', leave);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      r.dispose();
      rendererRef.current = null;
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
    };
  }, [data, layout, reduced, phone]);

  // камера следует за текущим треком, пока идёт полёт
  const currentTrackId = usePlayerStore((s) => s.queue[s.index]?.remote?.trackId);
  useEffect(() => {
    if (!flying || currentTrackId === undefined) return;
    const i = starIndexById.get(currentTrackId);
    if (i === undefined || !flightIdsRef.current.has(currentTrackId)) return;
    select(i);
    rendererRef.current?.focusStar(i, 2.5);
  }, [flying, currentTrackId, starIndexById]);

  async function playStar(i: number) {
    const s = data.stars[i]!;
    try {
      const tracks = await fetchTracksByIds([s.trackId]);
      if (tracks.length === 0) return pushToast('Трек недоступен', 'error');
      playCatalogTracks(tracks, 0, 'collection');
    } catch {
      pushToast('Не удалось запустить трек', 'error');
    }
  }

  async function startFlight() {
    if (flying) return setFlying(false);
    const start = selected >= 0 ? selected : brightestIndex(data.stars);
    if (start < 0) return;
    const route = planRoute(
      data.stars,
      data.edges,
      layout.xs,
      layout.ys,
      start,
      FLIGHT_LENGTH,
      Date.now(),
    );
    const ids = route.map((i) => data.stars[i]!.trackId);
    setBusy(true);
    try {
      const tracks = await fetchTracksByIds(ids);
      if (tracks.length === 0) return pushToast('Не удалось собрать маршрут', 'error');
      flightIdsRef.current = new Set(ids);
      setFlying(true);
      playCatalogTracks(tracks, 0, 'collection');
    } catch {
      pushToast('Не удалось начать полёт', 'error');
    } finally {
      setBusy(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const r = rendererRef.current;
    if (!r || (e.target as HTMLElement).tagName === 'INPUT') return;
    const step = 60;
    const rect = wrapRef.current!.getBoundingClientRect();
    switch (e.key) {
      case 'ArrowLeft':
        r.panBy(step, 0);
        break;
      case 'ArrowRight':
        r.panBy(-step, 0);
        break;
      case 'ArrowUp':
        r.panBy(0, step);
        break;
      case 'ArrowDown':
        r.panBy(0, -step);
        break;
      case '+':
      case '=':
        r.zoomAt(1.3, rect.width / 2, rect.height / 2);
        break;
      case '-':
        r.zoomAt(1 / 1.3, rect.width / 2, rect.height / 2);
        break;
      case '0':
        r.fit();
        break;
      case '/':
        searchRef.current?.focus();
        break;
      case 'f':
      case 'F':
        void startFlight();
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  const summary = `Галактика: ${data.stars.length} звёзд, ${data.constellations.length} созвездий. Для чтения списком откройте вкладку «Список».`;

  return (
    <div className="galaxy">
      <div className="galaxy__bar">
        <div className="galaxy__search">
          <Search size={16} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            placeholder="Найти звезду (/)"
            aria-label="Найти звезду по названию"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {results.length > 0 && (
            <ul className="galaxy__results" aria-label="Найденные звёзды">
              {results.map((i) => (
                <li key={data.stars[i]!.trackId}>
                  <button
                    type="button"
                    onClick={() => {
                      select(i);
                      rendererRef.current!.highlight = i;
                      rendererRef.current!.focusStar(i);
                      setQuery('');
                    }}
                  >
                    {data.stars[i]!.title}{' '}
                    <span className="muted">— {data.stars[i]!.artistName}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button
          type="button"
          className={`btn ${flying ? 'btn--primary' : 'btn--secondary'}`}
          aria-pressed={flying}
          disabled={busy}
          onClick={() => void startFlight()}
        >
          <Rocket size={16} aria-hidden="true" /> {flying ? 'Остановить полёт' : 'Полёт'}
        </button>
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => rendererRef.current?.fit()}
        >
          <Maximize size={16} aria-hidden="true" /> Показать всё
        </button>
      </div>

      <div
        ref={wrapRef}
        className="galaxy__stage"
        tabIndex={0}
        aria-label="Холст галактики: стрелки двигают, плюс и минус масштабируют, 0 вписывает, F запускает полёт"
        aria-describedby="galaxy-desc"
        onKeyDown={onKeyDown}
      >
        <canvas ref={canvasRef} aria-hidden="true" className="galaxy__canvas" />
        {selectedStar && (
          <div className="galaxy__card" role="dialog" aria-label={`Звезда: ${selectedStar.title}`}>
            <button
              type="button"
              className="icon-btn galaxy__close"
              aria-label="Закрыть карточку"
              onClick={() => select(-1)}
            >
              <X size={16} aria-hidden="true" />
            </button>
            <Cover url={selectedStar.coverUrl ?? undefined} size={64} className="galaxy__cover" />
            <div className="galaxy__meta">
              <strong>{selectedStar.title}</strong>
              <span>{selectedStar.artistName}</span>
              <span className="muted">
                {data.constellations.find((c) => c.id === selectedStar.constellationId)?.name ??
                  selectedStar.primaryGenre}
                {' · '}
                {selectedStar.listens} прослуш.
                {selectedStar.lastListenedAt &&
                  `, ${WHEN.format(new Date(selectedStar.lastListenedAt))}`}
              </span>
            </div>
            <div className="galaxy__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void playStar(selected)}
              >
                <Play size={16} aria-hidden="true" /> Слушать
              </button>
              <LikeButton trackId={selectedStar.trackId} title={selectedStar.title} />
            </div>
          </div>
        )}
      </div>
      <p id="galaxy-desc" className="muted galaxy__desc">
        {summary}
      </p>
      <p className="visually-hidden" aria-live="polite">
        {selectedStar
          ? `${selectedStar.title}, ${selectedStar.artistName}, ${selectedStar.primaryGenre}, ${selectedStar.listens} прослушиваний`
          : ''}
      </p>
    </div>
  );
}
