import { IMPORT_MAX_BYTES } from '@volna/shared';
import type { ImportItem } from '@volna/shared';
import { FileUp } from 'lucide-react';
import { useId, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { linkImport, parseImport } from '../../import/api';
import { importErrorMessage } from '../../import/matching';

type Tab = 'link' | 'text' | 'csv';

const TABS: { id: Tab; label: string }[] = [
  { id: 'link', label: 'Ссылка' },
  { id: 'text', label: 'Текст' },
  { id: 'csv', label: 'Файл CSV' },
];

const TEXT_EXAMPLE =
  'Наутилус Помпилиус — Скованные одной цепью\nЗемфира — Хочешь?\nNirvana - Lithium';

export interface LoadedSource {
  items: ImportItem[];
  name?: string | undefined;
}

function ExtLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

/** Шаг 1: источник списка. Вкладки «Ссылка», «Текст», «Файл CSV» и короткие инструкции под ними. */
export function SourceStep({
  spotifyEnabled,
  onLoaded,
  announce,
}: {
  spotifyEnabled: boolean;
  onLoaded: (source: LoadedSource) => void;
  announce: (message: string) => void;
}) {
  const base = useId();
  const [tab, setTab] = useState<Tab>('link');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({
    link: null,
    text: null,
    csv: null,
  });
  const fileRef = useRef<HTMLInputElement>(null);

  function select(next: Tab, focus = false) {
    setTab(next);
    setError(null);
    if (focus) tabRefs.current[next]?.focus();
  }

  function onTabKeys(e: KeyboardEvent) {
    const i = TABS.findIndex((t) => t.id === tab);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    select(TABS[next]!.id, true);
  }

  async function run(job: () => Promise<LoadedSource>) {
    setBusy(true);
    setError(null);
    try {
      const res = await job();
      if (res.items.length === 0) {
        setError(
          'Не удалось найти ни одной позиции. Проверьте формат: «Артист — Трек», по одной на строку.',
        );
        return;
      }
      announce(`Список загружен: ${res.items.length} позиций`);
      onLoaded(res);
    } catch (e) {
      setError(importErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const submitLink = () => {
    if (!url.trim()) return setError('Вставьте ссылку на плейлист или альбом');
    void run(async () => {
      const r = await linkImport(url.trim());
      return { items: r.items, name: r.name };
    });
  };

  const submitText = () => {
    if (!text.trim())
      return setError('Вставьте список: «Артист — Трек», по одной позиции на строку');
    void run(async () => ({ items: (await parseImport('text', text)).items }));
  };

  function readFile(file: File) {
    setError(null);
    if (file.size > IMPORT_MAX_BYTES) {
      setError('Файл больше 1 МБ. Разделите список на несколько файлов');
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onerror = () => setError('Не удалось прочитать файл');
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content.trim()) return setError('Файл пустой');
      void run(async () => ({ items: (await parseImport('csv', content)).items }));
    };
    reader.readAsText(file);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) readFile(file);
  }

  return (
    <div>
      <div className="tabs" role="tablist" aria-label="Откуда переносим" onKeyDown={onTabKeys}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`${base}-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className="tab"
            onClick={() => select(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${base}-panel-${tab}`} aria-labelledby={`${base}-tab-${tab}`}>
        {tab === 'link' && (
          <form
            className="import-form"
            onSubmit={(e) => {
              e.preventDefault();
              submitLink();
            }}
          >
            <div className="form-field">
              <label className="form-field__label" htmlFor={`${base}-url`}>
                Ссылка на плейлист или альбом
              </label>
              <input
                id={`${base}-url`}
                className="input"
                type="text"
                inputMode="url"
                autoComplete="off"
                placeholder="https://www.deezer.com/playlist/…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-describedby={`${base}-url-hint`}
              />
              <p id={`${base}-url-hint`} className="form-field__hint">
                {spotifyEnabled
                  ? 'Работают ссылки Deezer и Spotify (открытые плейлисты и альбомы).'
                  : 'Работают ссылки Deezer (открытые плейлисты и альбомы). Ссылки Spotify пока недоступны: выгрузите плейлист в CSV через Exportify и загрузите его во вкладке «Файл CSV».'}
              </p>
            </div>
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? 'Загружаем…' : 'Загрузить список'}
            </button>
          </form>
        )}

        {tab === 'text' && (
          <form
            className="import-form"
            onSubmit={(e) => {
              e.preventDefault();
              submitText();
            }}
          >
            <div className="form-field">
              <label className="form-field__label" htmlFor={`${base}-text`}>
                Список треков
              </label>
              <textarea
                id={`${base}-text`}
                className="input import-textarea"
                rows={8}
                placeholder={TEXT_EXAMPLE}
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-describedby={`${base}-text-hint`}
              />
              <p id={`${base}-text-hint`} className="form-field__hint">
                По одному треку на строку в формате «Артист — Трек». Номера и длительность в строке
                не мешают.
              </p>
            </div>
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? 'Разбираем…' : 'Продолжить'}
            </button>
          </form>
        )}

        {tab === 'csv' && (
          <div className="import-form">
            <div
              className={`dropzone${dragging ? ' dropzone--over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <FileUp size={28} aria-hidden="true" />
              <p>Перетащите CSV сюда или выберите файл</p>
              <button
                type="button"
                className="btn btn--secondary"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
              >
                Выбрать файл
              </button>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                className="visually-hidden"
                tabIndex={-1}
                aria-label="Файл CSV"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) readFile(file);
                  e.target.value = '';
                }}
              />
              {fileName && <p className="muted">{busy ? `Читаем ${fileName}…` : fileName}</p>}
            </div>
            <p className="form-field__hint">
              Нужны колонки с названием и исполнителем (Track Name / Artist Name, «Название» /
              «Исполнитель» и похожие). Разделитель определится сам.
            </p>
          </div>
        )}
      </div>

      {error && (
        <p className="hint hint--error import-error" role="alert">
          {error}
        </p>
      )}

      <section className="import-help" aria-labelledby={`${base}-help`}>
        <h2 id={`${base}-help`}>Откуда взять список</h2>
        <ul>
          <li>
            Яндекс Музыка: выделите треки в плейлисте и скопируйте списком, или выгрузите CSV через{' '}
            <ExtLink href="https://www.tunemymusic.com/">TuneMyMusic</ExtLink>.
          </li>
          <li>
            Spotify: CSV через <ExtLink href="https://exportify.net/">Exportify</ExtLink>.
          </li>
          <li>
            VK, Apple Music и другие:{' '}
            <ExtLink href="https://www.tunemymusic.com/">TuneMyMusic</ExtLink> → CSV.
          </li>
        </ul>
      </section>
    </div>
  );
}
