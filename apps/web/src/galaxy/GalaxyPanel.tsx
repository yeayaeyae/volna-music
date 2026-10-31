import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { QueryError, Skeleton } from '../components/catalog/QueryState';
import { galaxyQuery, runLayout } from './api';
import { GalaxyEmpty } from './GalaxyEmpty';
import { GalaxyList } from './GalaxyList';
import { GalaxySky } from './GalaxySky';
import { isGalaxyEmpty, limitGalaxy, MAX_STARS_DESKTOP, MAX_STARS_PHONE } from './logic';
import type { GalaxyData, GalaxyLayout } from './types';

const VIEW_KEY = 'volna.galaxy.view';
type View = 'sky' | 'list';

export function isPhoneProfile(): boolean {
  if (typeof window === 'undefined') return false;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return (
    window.matchMedia?.('(pointer: coarse)').matches === true ||
    window.innerWidth < 640 ||
    (mem !== undefined && mem <= 4)
  );
}

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'sky';
  } catch {
    return 'sky';
  }
}

export function GalaxyPanel() {
  const q = useQuery(galaxyQuery());
  const [view, setView] = useState<View>(readView);
  const [phone] = useState(isPhoneProfile);
  const data: GalaxyData | undefined = useMemo(
    () =>
      q.data ? limitGalaxy(q.data.data, phone ? MAX_STARS_PHONE : MAX_STARS_DESKTOP) : undefined,
    [q.data, phone],
  );
  const [computed, setComputed] = useState<{ data: GalaxyData; layout: GalaxyLayout } | null>(null);
  const layout = computed && computed.data === data ? computed.layout : null;

  useEffect(() => {
    if (!data || isGalaxyEmpty(data)) return;
    const job = runLayout(data);
    let alive = true;
    void job.promise.then((l) => alive && setComputed({ data, layout: l }));
    return () => {
      alive = false;
      job.cancel();
    };
  }, [data]);

  function choose(v: View) {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* без хранилища выбор просто не запоминается */
    }
  }

  if (q.isPending) return <Skeleton kind="cards" count={2} label="Загружаем галактику…" />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;
  if (!data || isGalaxyEmpty(data)) return <GalaxyEmpty />;

  const meta = q.data!.meta;
  return (
    <div>
      <div className="tabs" role="group" aria-label="Вид галактики">
        <button
          type="button"
          className="tab"
          aria-pressed={view === 'sky'}
          onClick={() => choose('sky')}
        >
          Небо
        </button>
        <button
          type="button"
          className="tab"
          aria-pressed={view === 'list'}
          onClick={() => choose('list')}
        >
          Список
        </button>
      </div>
      {meta?.truncated && (
        <p className="muted">
          Показаны {data.stars.length} из {meta.total}
        </p>
      )}
      {view === 'list' ? (
        <GalaxyList data={data} />
      ) : layout ? (
        <GalaxySky data={data} layout={layout} phone={phone} />
      ) : (
        <Skeleton kind="cards" count={1} label="Раскладываем звёзды…" />
      )}
    </div>
  );
}
