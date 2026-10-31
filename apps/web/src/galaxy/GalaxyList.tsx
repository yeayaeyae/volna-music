import { Play } from 'lucide-react';
import { useMemo, useState } from 'react';
import { playCatalogTracks } from '../catalog/playback';
import { pushToast } from '../toast/toastStore';
import { fetchTracksByIds } from './api';
import type { GalaxyData, GalaxyStar } from './types';

type Sort = 'listens' | 'title';

/** Текстовый режим: созвездия -> треки (те же данные, что на холсте). */
export function GalaxyList({ data }: { data: GalaxyData }) {
  const [current, setCurrent] = useState(data.constellations[0]?.id ?? '');
  const [sort, setSort] = useState<Sort>('listens');

  const byConstellation = useMemo(() => {
    const m = new Map<string, GalaxyStar[]>();
    for (const s of data.stars)
      (m.get(s.constellationId) ?? m.set(s.constellationId, []).get(s.constellationId)!).push(s);
    return m;
  }, [data.stars]);

  const tracks = useMemo(() => {
    const list = [...(byConstellation.get(current) ?? [])];
    list.sort(
      sort === 'title'
        ? (a, b) => a.title.localeCompare(b.title, 'ru')
        : (a, b) => b.listens - a.listens,
    );
    return list;
  }, [byConstellation, current, sort]);

  async function play(list: GalaxyStar[], start: number) {
    try {
      const dtos = await fetchTracksByIds(list.slice(0, 50).map((s) => s.trackId));
      const idx = dtos.findIndex((d) => d.id === list[start]!.trackId);
      playCatalogTracks(dtos, Math.max(0, idx), 'collection');
    } catch {
      pushToast('Не удалось запустить трек', 'error');
    }
  }

  const name = data.constellations.find((c) => c.id === current)?.name ?? '';
  return (
    <div className="galaxy-list">
      <nav aria-label="Созвездия">
        <ul>
          {data.constellations.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="galaxy-list__item"
                aria-current={c.id === current ? 'true' : undefined}
                onClick={() => setCurrent(c.id)}
              >
                {c.name} ({c.starCount})
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <section aria-label={`Треки созвездия ${name}`}>
        <div className="toolbar">
          <label>
            Сортировка{' '}
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="listens">по прослушиваниям</option>
              <option value="title">по названию</option>
            </select>
          </label>
          <button
            type="button"
            className="btn btn--primary"
            disabled={tracks.length === 0}
            onClick={() => void play(tracks, 0)}
          >
            <Play size={16} aria-hidden="true" /> Играть созвездие
          </button>
        </div>
        <ol className="galaxy-list__tracks">
          {tracks.map((s, i) => (
            <li key={s.trackId}>
              <button
                type="button"
                className="galaxy-list__track"
                onClick={() => void play(tracks, i)}
              >
                {s.title} — {s.artistName}, {s.listens} раз
                <span className="visually-hidden">. Нажмите, чтобы слушать</span>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
