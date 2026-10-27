import { useInfiniteQuery } from '@tanstack/react-query';
import { ListPlus, Plus } from 'lucide-react';
import { useCallback, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../../api/errors';
import { useAddToPlaylist, useCreatePlaylist } from '../../library/playlists';
import { myPlaylistsQuery } from '../../library/queries';
import { useRequireLogin } from '../../library/useRequireLogin';
import { pushToast } from '../../toast/toastStore';
import { countLabel } from '../../lib/format';
import { QueryError } from '../catalog/QueryState';
import { useModal } from '../useModal';
import { PlaylistForm } from './PlaylistForm';

interface Props {
  trackId: number;
  title?: string;
  className?: string;
}

/** Кнопка «Добавить в плейлист». Гость уходит на вход с возвратом; после закрытия окна фокус возвращается на кнопку. */
export function AddToPlaylistButton({ trackId, title, className = '' }: Props) {
  const [open, setOpen] = useState(false);
  const requireLogin = useRequireLogin();
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <button
        type="button"
        className={`icon-btn ${className}`.trim()}
        aria-label={title ? `Добавить в плейлист: ${title}` : 'Добавить в плейлист'}
        aria-haspopup="dialog"
        onClick={() => {
          if (requireLogin()) setOpen(true);
        }}
      >
        <ListPlus size={20} aria-hidden="true" />
      </button>
      {open && <AddToPlaylistDialog trackId={trackId} onClose={close} />}
    </>
  );
}

function AddToPlaylistDialog({ trackId, onClose }: { trackId: number; onClose: () => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  useModal(onClose, headingRef);

  const playlists = useInfiniteQuery(myPlaylistsQuery());
  const add = useAddToPlaylist();
  const create = useCreatePlaylist();
  const [creating, setCreating] = useState(false);
  const focusEl = useCallback((el: HTMLInputElement | null) => el?.focus(), []);
  const [pendingId, setPendingId] = useState<number | null>(null);

  async function addTo(playlistId: number, name: string) {
    setPendingId(playlistId);
    try {
      const { created } = await add.mutateAsync({ playlistId, trackId });
      pushToast(created ? `Добавлено в «${name}»` : `Трек уже есть в «${name}»`, 'success');
      onClose();
    } catch (e) {
      pushToast(errorMessage(e), 'error');
      setPendingId(null);
    }
  }

  const items = playlists.data?.pages.flatMap((p) => p.items) ?? [];

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={headingId} ref={headingRef} tabIndex={-1}>
          Добавить в плейлист
        </h2>

        {creating ? (
          <PlaylistForm
            submitLabel="Создать и добавить"
            onCancel={() => {
              setCreating(false);
              // кнопка «Отмена» исчезла вместе с формой: фокус не должен потеряться
              setTimeout(() => headingRef.current?.focus(), 0);
            }}
            onSubmit={async (input) => {
              const playlist = await create.mutateAsync(input);
              const { created } = await add.mutateAsync({ playlistId: playlist.id, trackId });
              pushToast(
                created
                  ? `Создан «${playlist.title}», трек добавлен`
                  : `Создан «${playlist.title}»`,
                'success',
              );
              onClose();
            }}
            titleRef={focusEl}
          />
        ) : (
          <>
            <button
              type="button"
              className="btn btn--secondary btn--block"
              onClick={() => setCreating(true)}
            >
              <Plus size={18} aria-hidden="true" /> Новый плейлист
            </button>

            {playlists.isPending && (
              <p className="muted" role="status">
                Загружаем плейлисты…
              </p>
            )}
            {playlists.isError && (
              <QueryError error={playlists.error} onRetry={() => void playlists.refetch()} />
            )}
            {playlists.isSuccess && items.length === 0 && (
              <p className="muted">У вас пока нет плейлистов. Создайте первый.</p>
            )}
            {items.length > 0 && (
              <ul className="pick-list" aria-label="Ваши плейлисты">
                {items.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      className="pick-list__item"
                      disabled={pendingId !== null}
                      onClick={() => void addTo(p.id, p.title)}
                    >
                      <span className="pick-list__title">{p.title}</span>
                      <span className="muted">
                        {countLabel(p.trackCount, ['трек', 'трека', 'треков'])}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {playlists.hasNextPage && (
              <button
                type="button"
                className="btn btn--ghost btn--block"
                disabled={playlists.isFetchingNextPage}
                onClick={() => void playlists.fetchNextPage()}
              >
                Показать ещё
              </button>
            )}
            <div className="modal__actions">
              <button type="button" className="btn btn--secondary" onClick={onClose}>
                Закрыть
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
