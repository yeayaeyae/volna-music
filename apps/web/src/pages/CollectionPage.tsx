import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { PlaylistDto, TrackDto } from '@volna/shared';
import { Heart, Play, Plus, Shuffle } from 'lucide-react';
import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { LazyGalaxyPanel } from './GalaxyPage';
import { LazyMemoriesPanel } from './MemoriesPage';
import { useNavigate, useSearchParams } from 'react-router';
import { Link } from '../components/TransitionLink';
import { RequireAuth } from '../auth/RequireAuth';
import { playCatalogTracks } from '../catalog/playback';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { QueryError, Skeleton } from '../components/catalog/QueryState';
import { LoadMore } from '../components/library/LoadMore';
import { PlaylistFormDialog } from '../components/library/PlaylistForm';
import { Cover } from '../components/player/parts';
import { countLabel } from '../lib/format';
import { usePageTitle } from '../lib/usePageTitle';
import { useCreatePlaylist } from '../library/playlists';
import {
  collectionQuery,
  historyQuery,
  likedTracksQuery,
  myPlaylistsQuery,
} from '../library/queries';
import { pushToast } from '../toast/toastStore';
import { thumbOf } from '../lib/thumb';

const TABS = [
  { id: 'galaxy', label: 'Галактика' },
  { id: 'memories', label: 'Гео-память' },
  { id: 'tracks', label: 'Треки' },
  { id: 'playlists', label: 'Плейлисты' },
  { id: 'history', label: 'История' },
] as const;
type TabId = (typeof TABS)[number]['id'];

function parseTab(value: string | null): TabId {
  return TABS.find((t) => t.id === value)?.id ?? 'tracks';
}

export function CollectionPage() {
  usePageTitle('Моя коллекция');
  return (
    <RequireAuth title="Моя коллекция">
      <CollectionContent />
    </RequireAuth>
  );
}

function CollectionContent() {
  const [params, setParams] = useSearchParams();
  const tab = parseTab(params.get('tab'));
  const baseId = useId();
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const collection = useQuery(collectionQuery());

  const counts: Partial<Record<TabId, number>> = {
    ...(collection.data && {
      tracks: collection.data.tracks.total,
      playlists: collection.data.playlists.total,
    }),
  };

  // Адрес применяется позже нажатия, поэтому при быстрых стрелках `tab` из замыкания устаревает (W4F-02).
  // Храним вкладки, уже выбранные пользователем, но ещё не появившиеся в адресе; следующий шаг считаем от последней.
  const pushed = useRef<TabId[]>([]);
  useEffect(() => {
    const idx = pushed.current.lastIndexOf(tab);
    if (idx >= 0) pushed.current.splice(0, idx + 1);
    else pushed.current = []; // адрес изменили снаружи (назад/вперёд)
  }, [tab]);

  function select(id: TabId, focus = false) {
    pushed.current.push(id);
    setParams(id === 'tracks' ? {} : { tab: id }, { replace: true });
    if (focus) tabRefs.current[id]?.focus();
  }

  // клавиатура по паттерну ARIA tabs: стрелки, Home, End
  function onKeyDown(e: KeyboardEvent) {
    const current = pushed.current.at(-1) ?? tab;
    const i = TABS.findIndex((t) => t.id === current);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    select(TABS[next]!.id, true);
  }

  return (
    <section className="entity">
      <h1>Моя коллекция</h1>

      <button
        type="button"
        className={`liked-card${tab === 'tracks' ? ' liked-card--active' : ''}`}
        onClick={() => select('tracks')}
      >
        <span className="liked-card__icon" aria-hidden="true">
          <Heart size={28} fill="currentColor" />
        </span>
        <span className="liked-card__text">
          <span className="liked-card__title">Любимые треки</span>
          <span className="liked-card__sub">
            {collection.data
              ? countLabel(collection.data.tracks.total, ['трек', 'трека', 'треков'])
              : 'Всё, что вам нравится'}
          </span>
        </span>
      </button>

      <div className="tabs" role="tablist" aria-label="Разделы коллекции" onKeyDown={onKeyDown}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${baseId}-tab-${t.id}`}
            className="tab"
            aria-selected={tab === t.id}
            aria-controls={`${baseId}-panel`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => select(t.id)}
          >
            {t.label}
            {counts[t.id] !== undefined && <span className="tab__count">{counts[t.id]}</span>}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${baseId}-panel`} aria-labelledby={`${baseId}-tab-${tab}`}>
        {tab === 'galaxy' && (
          <Suspense fallback={<p role="status">Загружаем…</p>}>
            <LazyGalaxyPanel />
          </Suspense>
        )}
        {tab === 'memories' && (
          <Suspense fallback={<p role="status">Загружаем…</p>}>
            <LazyMemoriesPanel />
          </Suspense>
        )}
        {tab === 'tracks' && <LikedTracksTab />}
        {tab === 'playlists' && <PlaylistsTab />}
        {tab === 'history' && <HistoryTab />}
      </div>
    </section>
  );
}

/** Контексты запуска для `listen`: вкладка «Треки» → `collection`, вкладка «История» → `history`. */
const TRACKS_CONTEXT = 'collection';
const HISTORY_CONTEXT = 'history';

function PlayButtons({ tracks }: { tracks: TrackDto[] }) {
  return (
    <div className="toolbar">
      <button
        type="button"
        className="btn btn--primary"
        disabled={tracks.length === 0}
        onClick={() => playCatalogTracks(tracks, 0, TRACKS_CONTEXT)}
      >
        <Play size={18} aria-hidden="true" /> Слушать
      </button>
      <button
        type="button"
        className="btn btn--secondary"
        disabled={tracks.length === 0}
        onClick={() => playCatalogTracks(tracks, 0, TRACKS_CONTEXT, { shuffle: true })}
      >
        <Shuffle size={18} aria-hidden="true" /> Перемешать
      </button>
    </div>
  );
}

function LikedTracksTab() {
  const q = useInfiniteQuery(likedTracksQuery());
  if (q.isPending) return <Skeleton kind="rows" count={6} label="Загружаем треки…" />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;

  const tracks = q.data.pages.flatMap((p) => p.items);
  if (tracks.length === 0) {
    return (
      <div className="empty">
        <h2>Здесь пока пусто</h2>
        <p>Нажмите на сердечко у трека, и он появится в этом списке.</p>
        <Link className="btn btn--primary" to="/">
          Найти музыку
        </Link>
      </div>
    );
  }
  return (
    <>
      <PlayButtons tracks={tracks} />
      <CatalogTrackList tracks={tracks} context={TRACKS_CONTEXT} label="Понравившиеся треки" />
      <LoadMore query={q} />
    </>
  );
}

function PlaylistsTab() {
  const q = useInfiniteQuery(myPlaylistsQuery());
  const navigate = useNavigate();
  const create = useCreatePlaylist();
  const [creating, setCreating] = useState(false);
  const closeCreate = useCallback(() => setCreating(false), []);

  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <div className="toolbar">
        <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
          <Plus size={18} aria-hidden="true" /> Новый плейлист
        </button>
      </div>

      {q.isPending && <Skeleton kind="cards" count={4} label="Загружаем плейлисты…" />}
      {q.isError && <QueryError error={q.error} onRetry={() => void q.refetch()} />}
      {q.isSuccess && items.length === 0 && (
        <div className="empty">
          <h2>Плейлистов пока нет</h2>
          <p>Создайте плейлист и собирайте в нём музыку по настроению.</p>
        </div>
      )}
      {items.length > 0 && (
        <ul className="playlist-grid stagger" aria-label="Мои плейлисты">
          {items.map((p) => (
            <PlaylistCard key={p.id} playlist={p} />
          ))}
        </ul>
      )}
      <LoadMore query={q} />

      {creating && (
        <PlaylistFormDialog
          heading="Новый плейлист"
          submitLabel="Создать"
          onCancel={closeCreate}
          onSubmit={async (input) => {
            const playlist = await create.mutateAsync(input);
            setCreating(false);
            pushToast(`Плейлист «${playlist.title}» создан`, 'success');
            navigate(`/playlist/${playlist.id}`);
          }}
        />
      )}
    </>
  );
}

function PlaylistCard({ playlist: p }: { playlist: PlaylistDto }) {
  return (
    <li className="playlist-card">
      <Link to={`/playlist/${p.id}`} tabIndex={-1} aria-hidden="true">
        <Cover url={thumbOf(p)} className="cover--card" />
      </Link>
      <Link to={`/playlist/${p.id}`} className="playlist-card__title">
        {p.title}
      </Link>
      <span className="playlist-card__sub">
        {countLabel(p.trackCount, ['трек', 'трека', 'треков'])} ·{' '}
        {p.isPublic ? 'публичный' : 'приватный'}
      </span>
    </li>
  );
}

const WHEN = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function HistoryTab() {
  const q = useInfiniteQuery(historyQuery());
  if (q.isPending) return <Skeleton kind="rows" count={6} label="Загружаем историю…" />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => void q.refetch()} />;

  const items = q.data.pages.flatMap((p) => p.items);
  if (items.length === 0) {
    return (
      <div className="empty">
        <h2>История пуста</h2>
        <p>Здесь появятся треки, которые вы послушали.</p>
      </div>
    );
  }
  return (
    <>
      <CatalogTrackList
        tracks={items.map((i) => i.track)}
        context={HISTORY_CONTEXT}
        label="История прослушиваний"
        keys={items.map((i) => i.id)}
        renderActions={(_t, i) => {
          const item = items[i]!;
          return (
            <span className="history-meta">
              {item.repeatCount > 1 && (
                <span className="badge">
                  <span aria-hidden="true">×{item.repeatCount}</span>
                  <span className="visually-hidden">Подряд прослушано раз: {item.repeatCount}</span>
                </span>
              )}{' '}
              <time dateTime={item.listenedAt}>{WHEN.format(new Date(item.listenedAt))}</time>
            </span>
          );
        }}
      />
      <LoadMore query={q} />
    </>
  );
}
