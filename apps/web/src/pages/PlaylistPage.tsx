import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Globe, Lock, Pencil, Play, Shuffle, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { errorMessage } from '../api/errors';
import { ApiRequestError } from '../api/requestError';
import { useAuth } from '../auth/useAuth';
import { playCatalogTracks } from '../catalog/playback';
import { CatalogTrackList } from '../components/catalog/CatalogTrackList';
import { PageHero } from '../components/catalog/PageHero';
import { EntityError, isMissingEntity } from '../components/catalog/NotFound';
import { Skeleton } from '../components/catalog/QueryState';
import { PlaylistFormDialog } from '../components/library/PlaylistForm';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Cover } from '../components/player/parts';
import { countLabel, formatTotalDuration } from '../lib/format';
import { usePageTitle } from '../lib/usePageTitle';
import {
  useDeletePlaylist,
  useRemoveEntry,
  useReorderPlaylist,
  useUpdatePlaylist,
} from '../library/playlists';
import { playlistQuery } from '../library/queries';
import { pushToast } from '../toast/toastStore';

type Direction = 'up' | 'down';

export function PlaylistPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const playlist = useQuery({
    ...playlistQuery(id),
    retry: (count, error) => !(error instanceof ApiRequestError && error.status < 500) && count < 1,
  });

  const numericId = playlist.data?.id ?? 0;
  const update = useUpdatePlaylist(numericId);
  const remove = useDeletePlaylist(numericId);
  const removeEntry = useRemoveEntry(numericId);
  const reorder = useReorderPlaylist(numericId);

  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [announce, setAnnounce] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  // какую кнопку вернуть в фокус после перестановки (строка перерисуется на новом месте)
  const pendingFocus = useRef<{ entryId: number; dir: Direction } | null>(null);
  const closeEdit = useCallback(() => setEditing(false), []);
  const closeDelete = useCallback(() => setDeleting(false), []);

  const entries = playlist.data?.tracks;
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target || !entries) return;
    pendingFocus.current = null;
    const find = (dir: Direction) =>
      document.querySelector<HTMLButtonElement>(`[data-move="${target.entryId}:${dir}"]`);
    const same = find(target.dir);
    // дошли до края — кнопка выключилась, фокус переходит на парную
    (same && !same.disabled ? same : find(target.dir === 'up' ? 'down' : 'up'))?.focus();
  }, [entries]);

  usePageTitle(
    playlist.data?.title ??
      (playlist.isError && isMissingEntity(playlist.error) ? 'Плейлист не найден' : 'Плейлист'),
  );

  if (playlist.isPending) return <Skeleton kind="rows" count={6} label="Загружаем плейлист…" />;
  if (playlist.isError) {
    return (
      <EntityError
        error={playlist.error}
        onRetry={() => void playlist.refetch()}
        notFoundTitle="Плейлист не найден"
      />
    );
  }

  const p = playlist.data;
  const isOwner = user?.id === p.owner.id;
  const tracks = p.tracks.map((e) => e.track);
  const totalSec = tracks.reduce((sum, t) => sum + (t.durationSec ?? 0), 0);
  const cover = p.coverUrl ?? tracks.find((t) => t.coverUrl)?.coverUrl ?? undefined;

  function move(index: number, dir: Direction) {
    const ids = p.tracks.map((e) => e.id);
    const j = dir === 'up' ? index - 1 : index + 1;
    if (j < 0 || j >= ids.length) return;
    const entryId = ids[index]!;
    ids[index] = ids[j]!;
    ids[j] = entryId;
    pendingFocus.current = { entryId, dir };
    setAnnounce(`«${p.tracks[index]!.track.title}»: позиция ${j + 1} из ${ids.length}`);
    reorder.mutate(ids);
  }

  function removeAt(index: number) {
    const entry = p.tracks[index]!;
    removeEntry.mutate(entry.id, {
      onSuccess: () => setAnnounce(`«${entry.track.title}» удалён из плейлиста`),
    });
    // строка исчезнет вместе с кнопкой: фокус на заголовок, чтобы не потерять место
    headingRef.current?.focus();
  }

  return (
    <article className="entity">
      <PageHero coverUrl={cover} className="hero--playlist">
        <Cover url={cover} className="cover--hero" size={600} eager />
        <div className="entity__info">
          <p className="entity__kind">
            Плейлист{' '}
            <span className="badge">
              {p.isPublic ? (
                <>
                  <Globe size={12} aria-hidden="true" /> Публичный
                </>
              ) : (
                <>
                  <Lock size={12} aria-hidden="true" /> Приватный
                </>
              )}
            </span>
          </p>
          <h1 ref={headingRef} tabIndex={-1}>
            {p.title}
          </h1>
          {p.description && <p className="entity__desc">{p.description}</p>}
          <p className="muted entity__meta">
            {p.owner.displayName}
            {' · '}
            {countLabel(tracks.length, ['трек', 'трека', 'треков'])}
            {totalSec > 0 && ` · ${formatTotalDuration(totalSec)}`}
          </p>
          <div className="toolbar">
            <button
              type="button"
              className="play-btn play-btn--large hero__play"
              aria-label="Слушать"
              disabled={tracks.length === 0}
              onClick={() => playCatalogTracks(tracks, 0, 'playlist')}
            >
              <Play size={30} fill="currentColor" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={tracks.length === 0}
              onClick={() => playCatalogTracks(tracks, 0, 'playlist', { shuffle: true })}
            >
              <Shuffle size={18} aria-hidden="true" /> Перемешать
            </button>
            {isOwner && (
              <>
                <button type="button" className="btn btn--ghost" onClick={() => setEditing(true)}>
                  <Pencil size={18} aria-hidden="true" /> Изменить
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => setDeleting(true)}>
                  <Trash2 size={18} aria-hidden="true" /> Удалить
                </button>
              </>
            )}
          </div>
        </div>
      </PageHero>

      <p className="visually-hidden" role="status">
        {announce}
      </p>

      {tracks.length === 0 ? (
        <p className="muted">
          {isOwner
            ? 'В плейлисте пока нет треков. Нажмите «Добавить в плейлист» у любого трека в каталоге.'
            : 'В этом плейлисте пока нет треков.'}
        </p>
      ) : (
        <CatalogTrackList
          tracks={tracks}
          context="playlist"
          label={`Треки плейлиста ${p.title}`}
          keys={p.tracks.map((e) => e.id)}
          {...(isOwner && {
            rowClassName: 'track-row--editing',
            renderActions: (t, i) => {
              const entryId = p.tracks[i]!.id;
              return (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    data-move={`${entryId}:up`}
                    aria-label={`Выше: ${t.title}`}
                    disabled={i === 0}
                    onClick={() => move(i, 'up')}
                  >
                    <ArrowUp size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    data-move={`${entryId}:down`}
                    aria-label={`Ниже: ${t.title}`}
                    disabled={i === tracks.length - 1}
                    onClick={() => move(i, 'down')}
                  >
                    <ArrowDown size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Убрать из плейлиста: ${t.title}`}
                    onClick={() => removeAt(i)}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </>
              );
            },
          })}
        />
      )}

      {editing && (
        <PlaylistFormDialog
          heading="Изменить плейлист"
          submitLabel="Сохранить"
          initial={{ title: p.title, description: p.description ?? '', isPublic: p.isPublic }}
          onCancel={closeEdit}
          onSubmit={async (input) => {
            await update.mutateAsync(input);
            setEditing(false);
            pushToast('Плейлист обновлён', 'success');
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Удалить плейлист?"
          message={`«${p.title}» будет удалён вместе с составом. Сами треки останутся в каталоге.`}
          confirmLabel="Удалить"
          onCancel={closeDelete}
          onConfirm={() => {
            if (remove.isPending) return;
            remove.mutate(undefined, {
              onSuccess: () => {
                pushToast('Плейлист удалён', 'success');
                navigate('/collection?tab=playlists', { replace: true });
              },
              onError: (e) => {
                setDeleting(false);
                pushToast(errorMessage(e), 'error');
              },
            });
          }}
        />
      )}
    </article>
  );
}
