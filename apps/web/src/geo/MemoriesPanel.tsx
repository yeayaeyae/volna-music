import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { LocateFixed, Play } from 'lucide-react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { playCatalogTracks } from '../catalog/playback';
import { QueryError } from '../components/catalog/QueryState';
import { countLabel } from '../lib/format';
import { overviewQuery, placesQuery, placeTracksQuery } from './api';
import { useGeoStore } from './geoStore';
import { PERIODS, periodFrom, placeLabel } from './logic';
import type { MapView } from './MemoryMap';
import type { GeoPlaceDto, MemoryPeriod } from './types';

const MemoryMap = lazy(() => import('./MemoryMap'));
const LISTENS = ['прослушивание', 'прослушивания', 'прослушиваний'] as const;

/** Карта «где я слушал» + список мест (текстовая альтернатива) + треки выбранного места. */
export function MemoriesPanel() {
  const enabled = useGeoStore((s) => s.enabled);
  const [period, setPeriod] = useState<MemoryPeriod>('all');
  const [view, setView] = useState<MapView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [target, setTarget] = useState<{ lat: number; lng: number; n: number } | null>(null);
  const [locateError, setLocateError] = useState<string | null>(null);
  const from = useMemo(() => periodFrom(period), [period]);

  const overview = useQuery(overviewQuery(from));
  const local = useQuery({
    ...placesQuery({ bbox: view?.bbox ?? '', zoom: view?.zoom ?? 4, from }),
    enabled: view !== null,
    placeholderData: keepPreviousData,
  });
  const places: GeoPlaceDto[] = local.data ?? overview.data ?? [];
  const current = places.find((p) => p.geohash === selected) ?? null;

  async function locate() {
    setLocateError(null);
    try {
      // Модуль геолокации грузится только здесь и только при включённой настройке (кнопка скрыта иначе).
      const pos = await import('./position');
      const fix = await pos.getPosition({ maximumAge: 60_000, timeout: 10_000 });
      setTarget({ lat: fix.lat, lng: fix.lng, n: Date.now() });
    } catch {
      setLocateError('Не удалось определить, где вы. Проверьте разрешение браузера.');
    }
  }

  return (
    <div className="geo-panel">
      <div className="toolbar geo-panel__bar">
        <div className="segmented" role="group" aria-label="Период">
          {PERIODS.map((p) => (
            <label key={p.id} className="segmented__item">
              <input
                type="radio"
                name="geo-period"
                checked={period === p.id}
                onChange={() => setPeriod(p.id)}
              />
              <span>{p.label}</span>
            </label>
          ))}
        </div>
        {enabled && (
          <button type="button" className="btn btn--secondary" onClick={() => void locate()}>
            <LocateFixed size={18} aria-hidden="true" /> Где я
          </button>
        )}
      </div>
      {locateError && (
        <p className="form-error" role="alert">
          {locateError}
        </p>
      )}
      {!enabled && (
        <p className="muted">
          Гео-память выключена: новые места не записываются. Включить можно в{' '}
          <Link to="/settings">настройках</Link>. Уже сохранённые места показаны ниже.
        </p>
      )}

      <Suspense
        fallback={
          <div className="geo-map geo-map--loading" role="status">
            Загружаем карту…
          </div>
        }
      >
        <MemoryMap
          places={places}
          selected={selected}
          onSelect={setSelected}
          onViewChange={setView}
          fit={overview.data ?? null}
          target={target}
        />
      </Suspense>

      {overview.isError && (
        <QueryError error={overview.error} onRetry={() => void overview.refetch()} />
      )}
      {!overview.isPending && !overview.isError && places.length === 0 && (
        <p className="muted" role="status">
          Пока нет мест. Послушайте музыку при включённой гео-памяти, и они появятся здесь.
        </p>
      )}

      {current && <PlaceDetails place={current} from={from} />}

      <details className="geo-list" open={places.length > 0 && places.length <= 20}>
        <summary>Список мест ({places.length})</summary>
        <ul>
          {places.map((p) => (
            <li key={p.geohash}>
              <button
                type="button"
                className="geo-list__item"
                aria-pressed={p.geohash === selected}
                onClick={() => setSelected(p.geohash)}
              >
                <strong>{placeLabel(p)}</strong>
                <span className="muted">
                  {countLabel(p.listenCount, LISTENS)}
                  {p.topTracks[0] ? `, чаще всего «${p.topTracks[0].title}»` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function PlaceDetails({ place, from }: { place: GeoPlaceDto; from?: string }) {
  const q = useQuery(placeTracksQuery(place.geohash, from));
  const tracks = q.data?.map((i) => i.track) ?? [];
  return (
    <section className="geo-place" aria-label={placeLabel(place)}>
      <h2>Тут ты слушал…</h2>
      <p className="muted">
        {placeLabel(place)} · {countLabel(place.listenCount, LISTENS)}
      </p>
      {q.isPending && <p role="status">Загружаем треки…</p>}
      {q.isError && <QueryError error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && (
        <ol className="geo-place__tracks">
          {q.data.map((i) => (
            <li key={i.track.id}>
              {i.track.title}{' '}
              <span className="muted">
                · {i.track.artists.map((a) => a.name).join(', ')} ({i.listenCount})
              </span>
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        className="btn btn--primary"
        disabled={tracks.length === 0}
        onClick={() => playCatalogTracks(tracks, 0, 'collection')}
      >
        <Play size={18} aria-hidden="true" /> Включить саундтрек этого места
      </button>
    </section>
  );
}
