import {
  ArrowDownAZ,
  ArrowUpAZ,
  FolderPlus,
  HardDrive,
  Pause,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Cover } from '../components/player/parts';
import { formatBytes, formatTime } from '../lib/format';
import {
  audioFilesFromInput,
  filesFromDrop,
  pickDirectoryFiles,
  supportsDirectoryPicker,
  supportsFolderImport,
} from '../local/collect';
import { describeImportProblems, formatImportSummary, skippedCount } from '../local/report';
import {
  loadSort,
  saveSort,
  filterTracks,
  sortTracks,
  type SortKey,
  type SortState,
} from '../local/list';
import { toPlayerTrack, useLocalLibrary } from '../local/localLibraryStore';
import { selectCurrentTrack, usePlayerStore } from '../player/playerStore';
import { pushToast } from '../toast/toastStore';

const SORT_LABELS: Record<SortKey, string> = {
  addedAt: 'Дата добавления',
  title: 'Название',
  artist: 'Исполнитель',
  album: 'Альбом',
  duration: 'Длительность',
};

type Pending = { kind: 'one'; id: string; title: string } | { kind: 'all' } | null;

export function LocalPage() {
  const status = useLocalLibrary((s) => s.status);
  const tracks = useLocalLibrary((s) => s.tracks);
  const coverUrls = useLocalLibrary((s) => s.coverUrls);
  const importing = useLocalLibrary((s) => s.importing);
  const report = useLocalLibrary((s) => s.report);
  const persisted = useLocalLibrary((s) => s.persisted);
  const usage = useLocalLibrary((s) => s.usage);
  const load = useLocalLibrary((s) => s.load);
  const addFiles = useLocalLibrary((s) => s.addFiles);
  const remove = useLocalLibrary((s) => s.remove);
  const removeAll = useLocalLibrary((s) => s.removeAll);
  const dismissReport = useLocalLibrary((s) => s.dismissReport);

  const currentId = usePlayerStore((s) => selectCurrentTrack(s)?.id);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playQueue = usePlayerStore((s) => s.playQueue);
  const toggle = usePlayerStore((s) => s.toggle);

  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState>(loadSort);
  const [dragging, setDragging] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (status === 'idle') void load();
  }, [status, load]);

  const visible = useMemo(
    () => sortTracks(filterTracks(tracks, query), sort),
    [tracks, query, sort],
  );
  const playerTracks = useMemo(
    () => visible.map((r) => toPlayerTrack(r, coverUrls[r.id])),
    [visible, coverUrls],
  );
  const totalSize = useMemo(() => tracks.reduce((sum, t) => sum + t.size, 0), [tracks]);

  const busy = importing !== null || status === 'loading' || status === 'idle';
  const folderSupported = supportsFolderImport();

  const updateSort = (next: SortState) => {
    setSort(next);
    saveSort(next);
  };

  const onPickFolder = async () => {
    if (supportsDirectoryPicker()) {
      try {
        const files = await pickDirectoryFiles();
        if (files === null) return; // отмена
        if (files.length === 0) pushToast('В выбранной папке нет аудиофайлов', 'info');
        else void addFiles(files);
      } catch {
        pushToast('Не удалось открыть папку', 'error');
      }
    } else {
      folderInput.current?.click();
    }
  };

  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (busy) return;
    const files = await filesFromDrop(e.dataTransfer);
    if (files.length === 0) pushToast('В перетащенном нет аудиофайлов', 'info');
    else void addFiles(files);
  };

  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setDragging(true);
  };

  const playAt = (index: number) => {
    const track = playerTracks[index];
    if (!track) return;
    if (track.id === currentId) toggle();
    else playQueue(playerTracks, index);
  };

  const shuffleAll = () => {
    if (playerTracks.length === 0) return;
    playQueue(playerTracks, Math.floor(Math.random() * playerTracks.length), { shuffle: true });
  };

  const confirmPending = async () => {
    const p = pending;
    setPending(null);
    try {
      if (p?.kind === 'one') await remove(p.id);
      else if (p?.kind === 'all') await removeAll();
    } catch {
      pushToast('Не удалось удалить файлы', 'error');
    }
  };

  const problems = report ? describeImportProblems(report) : [];

  return (
    <section
      className={`local-page${dragging ? ' local-page--drag' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <h1>Мои файлы</h1>
      <p className="muted">
        Ваша музыка с этого устройства. Файлы хранятся только в браузере и никуда не отправляются.
      </p>

      <div className="toolbar">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() => filesInput.current?.click()}
        >
          <Plus size={18} aria-hidden="true" /> Добавить файлы
        </button>
        {folderSupported && (
          <button
            type="button"
            className="btn btn--secondary"
            disabled={busy}
            onClick={onPickFolder}
          >
            <FolderPlus size={18} aria-hidden="true" /> Добавить папку
          </button>
        )}
      </div>

      <input
        ref={filesInput}
        type="file"
        multiple
        accept="audio/*,.mp3,.flac,.ogg,.opus,.wav,.m4a,.aac"
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          void addFiles(files);
        }}
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        hidden
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(e) => {
          const files = audioFilesFromInput(e.target.files);
          e.target.value = '';
          if (files.length === 0) pushToast('В выбранной папке нет аудиофайлов', 'info');
          else void addFiles(files);
        }}
      />

      {importing && (
        <div className="panel" role="status">
          <div>
            Добавляем {Math.min(importing.done + 1, importing.total)} из {importing.total}
            {importing.current ? `: ${importing.current}` : ''}
          </div>
          <progress
            className="progress"
            value={importing.done}
            max={importing.total}
            aria-label="Прогресс добавления файлов"
          />
        </div>
      )}

      {report && (
        <div className={`panel${report.noSpace.length > 0 ? ' panel--error' : ''}`} role="status">
          <div className="panel__head">
            <strong>{formatImportSummary(report)}</strong>
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              aria-label="Закрыть сообщение"
              onClick={dismissReport}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {skippedCount(report) > 0 && (
            <ul className="panel__list">
              {problems.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {status === 'error' && (
        <div className="panel panel--error" role="alert">
          Не удалось открыть хранилище браузера. В приватном режиме локальные файлы могут быть
          недоступны.
        </div>
      )}

      {status === 'ready' && tracks.length === 0 && !importing && (
        <div className="empty">
          <HardDrive size={48} aria-hidden="true" />
          <h2>Здесь пока пусто</h2>
          <p className="muted">
            Добавьте mp3, flac, ogg, opus, wav, m4a или aac с вашего устройства — и слушайте их в
            плеере Volna. Можно перетащить файлы прямо на эту страницу.
          </p>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => filesInput.current?.click()}
          >
            <Plus size={18} aria-hidden="true" /> Добавить файлы
          </button>
        </div>
      )}

      {tracks.length > 0 && (
        <>
          <div className="storage-info muted">
            Файлов: {tracks.length} · Занято: {formatBytes(totalSize)}
            {usage && (
              <>
                {' '}
                · Хранилище браузера: {formatBytes(usage.usage)} из {formatBytes(usage.quota)}
              </>
            )}
          </div>
          {persisted === false && (
            <p className="muted storage-hint">
              Браузер может очистить эти файлы при нехватке места на устройстве. Чтобы этого не
              случилось, установите Volna как приложение или разрешите постоянное хранение в
              настройках сайта.
            </p>
          )}

          <div className="toolbar">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => playQueue(playerTracks, 0, { shuffle: false })}
              disabled={visible.length === 0}
            >
              <Play size={18} aria-hidden="true" /> Слушать всё
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={shuffleAll}
              disabled={visible.length === 0}
            >
              <Shuffle size={18} aria-hidden="true" /> Перемешать
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={() => setPending({ kind: 'all' })}
            >
              <Trash2 size={18} aria-hidden="true" /> Удалить все
            </button>
          </div>

          <div className="toolbar toolbar--filters">
            <label className="search-field">
              <Search size={18} aria-hidden="true" />
              <input
                type="search"
                value={query}
                placeholder="Поиск по названию, исполнителю, альбому"
                aria-label="Поиск по моим файлам"
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <label className="select-field">
              <span className="visually-hidden">Сортировка</span>
              <select
                value={sort.key}
                onChange={(e) => updateSort({ ...sort, key: e.target.value as SortKey })}
              >
                {(Object.keys(SORT_LABELS) as SortKey[]).map((k) => (
                  <option key={k} value={k}>
                    {SORT_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="icon-btn"
              aria-label={sort.dir === 'asc' ? 'По возрастанию' : 'По убыванию'}
              onClick={() => updateSort({ ...sort, dir: sort.dir === 'asc' ? 'desc' : 'asc' })}
            >
              {sort.dir === 'asc' ? (
                <ArrowDownAZ size={20} aria-hidden="true" />
              ) : (
                <ArrowUpAZ size={20} aria-hidden="true" />
              )}
            </button>
          </div>

          {visible.length === 0 ? (
            <p className="muted">Ничего не найдено</p>
          ) : (
            <ul className="track-list">
              {visible.map((t, i) => {
                const isCurrent = `local:${t.id}` === currentId;
                return (
                  <li key={t.id} className={`track-row${isCurrent ? ' track-row--current' : ''}`}>
                    <button
                      type="button"
                      className="track-row__main"
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => playAt(i)}
                    >
                      {/* доступное имя собирается из содержимого: оно начинается с действия и содержит весь
                          видимый текст (WCAG 2.5.3 «Label in Name») */}
                      <span className="visually-hidden">
                        {isCurrent && isPlaying ? 'Пауза' : 'Воспроизвести'}:{' '}
                      </span>
                      <span className="track-row__cover">
                        <Cover url={coverUrls[t.id]} className="cover--sm" />
                        {isCurrent && (
                          <span className="track-row__state" aria-hidden="true">
                            {isPlaying ? <Pause size={18} /> : <Play size={18} />}
                          </span>
                        )}
                      </span>
                      <span className="track-row__text">
                        <span className="track-row__title">{t.title}</span>
                        <span className="track-row__sub">
                          {t.artist}
                          {t.album && <span className="track-row__album-inline"> · {t.album}</span>}
                        </span>
                      </span>
                      <span className="track-row__album">{t.album}</span>
                      <span className="track-row__dur">{formatTime(t.durationSec)}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Удалить: ${t.title}`}
                      onClick={() => setPending({ kind: 'one', id: t.id, title: t.title })}
                    >
                      <Trash2 size={18} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {pending && (
        <ConfirmDialog
          title={pending.kind === 'one' ? 'Удалить файл?' : 'Удалить все файлы?'}
          message={
            pending.kind === 'one'
              ? `«${pending.title}» будет удалён из браузера. Исходный файл на устройстве не затрагивается.`
              : `Все ${tracks.length} файлов будут удалены из браузера. Исходные файлы на устройстве не затрагиваются.`
          }
          confirmLabel="Удалить"
          onConfirm={confirmPending}
          onCancel={() => setPending(null)}
        />
      )}
    </section>
  );
}
