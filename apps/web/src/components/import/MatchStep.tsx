import type { ImportItem, TrackDto } from '@volna/shared';
import { Play } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { playCatalogTracks } from '../../catalog/playback';
import { artistLine } from '../../catalog/playerTrack';
import { isPreviewTrack, type PreviewFields } from '../../catalog/preview';
import { matchImport } from '../../import/api';
import {
  groupMatches,
  importErrorMessage,
  matchAll,
  type MatchedEntry,
  type MatchProgress,
} from '../../import/matching';
import { countLabel } from '../../lib/format';

export interface MatchState {
  entries: MatchedEntry[];
  checked: Set<number>;
  picks: Record<number, number | null>;
}

const fmt = (i: ImportItem) => `${i.artist} — ${i.title}`;
const trackLabel = (t: TrackDto) => `${t.title} — ${artistLine(t)}`;

/** Шаг 2: подбор по каталогу с прогрессом и три группы результатов. */
export function MatchStep({
  items,
  state,
  onState,
  onBack,
  onNext,
  announce,
  selectedCount,
}: {
  items: ImportItem[];
  state: MatchState | null;
  onState: (s: MatchState) => void;
  onBack: () => void;
  onNext: () => void;
  announce: (message: string) => void;
  selectedCount: number;
}) {
  const [lookup, setLookup] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<MatchProgress>({ done: 0, total: items.length });
  const [wait, setWait] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function start() {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setError(null);
    setProgress({ done: 0, total: items.length });
    try {
      const entries = await matchAll(items, matchImport, {
        lookupExternal: lookup,
        signal: ctrl.signal,
        onProgress: setProgress,
        onWait: setWait,
      });
      const g = groupMatches(entries);
      onState({
        entries,
        checked: new Set(g.matched.map((e) => e.index)),
        picks: {},
      });
      announce(
        `Сопоставление завершено: найдено ${g.matched.length}, похоже ${g.ambiguous.length}, не найдено ${g.missing.length}`,
      );
    } catch (e) {
      if (!ctrl.signal.aborted) setError(importErrorMessage(e));
    } finally {
      if (!ctrl.signal.aborted) setRunning(false);
      setWait(0);
    }
  }

  if (!state) {
    return (
      <div className="import-form">
        <p>
          В списке {countLabel(items.length, ['позиция', 'позиции', 'позиций'])}. Подберём их среди
          треков каталога.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={lookup}
            disabled={running}
            onChange={(e) => setLookup(e.target.checked)}
          />
          <span>Искать недостающее в Audius</span>
        </label>
        {running && (
          <div className="import-progress">
            <progress
              className="progress"
              aria-label="Сопоставление треков"
              max={progress.total}
              value={progress.done}
            />
            <p className="muted">
              {wait > 0
                ? `Лимит запросов: продолжим через ${wait} с`
                : `Обработано ${progress.done} из ${progress.total}`}
            </p>
          </div>
        )}
        {error && (
          <p className="hint hint--error import-error" role="alert">
            {error}
          </p>
        )}
        <div className="toolbar">
          <button type="button" className="btn btn--ghost" onClick={onBack} disabled={running}>
            Назад
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void start()}
            disabled={running}
          >
            {running ? 'Ищем…' : error ? 'Повторить' : 'Найти в каталоге'}
          </button>
        </div>
      </div>
    );
  }

  const current = state;
  const groups = groupMatches(current.entries);
  const allChecked =
    groups.matched.length > 0 && groups.matched.every((e) => current.checked.has(e.index));

  function toggle(index: number) {
    const checked = new Set(current.checked);
    if (checked.has(index)) checked.delete(index);
    else checked.add(index);
    onState({ ...current, checked });
  }

  function toggleAll() {
    onState({
      ...current,
      checked: allChecked ? new Set() : new Set(groups.matched.map((e) => e.index)),
    });
  }

  return (
    <div className="import-results">
      <progress
        className="progress"
        aria-label="Сопоставление треков"
        max={items.length}
        value={items.length}
      />

      <section aria-labelledby="import-found">
        <div className="import-group__head">
          <h2 id="import-found">Найдено: {groups.matched.length}</h2>
          {groups.matched.length > 0 && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={toggleAll}>
              {allChecked ? 'Снять все' : 'Выбрать все'}
            </button>
          )}
        </div>
        {groups.matched.length === 0 ? (
          <p className="muted">Уверенных совпадений нет.</p>
        ) : (
          <ul className="import-list">
            {groups.matched.map((e) => (
              <li key={e.index} className="import-row">
                <label className="check import-row__main">
                  <input
                    type="checkbox"
                    checked={current.checked.has(e.index)}
                    onChange={() => toggle(e.index)}
                  />
                  <span className="import-row__text">
                    <span className="import-row__title">
                      {trackLabel(e.track!)}
                      {(e.source === 'jamendo-new' || e.source === 'audius-new') && (
                        <span className="badge badge--new">новое</span>
                      )}
                      {isPreviewTrack(e.track as PreviewFields) && (
                        <span className="badge badge--preview">превью</span>
                      )}
                    </span>
                    <span className="muted import-row__src">В списке: {fmt(e.item)}</span>
                  </span>
                </label>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Прослушать: ${trackLabel(e.track!)}`}
                  onClick={() => playCatalogTracks([e.track!], 0, 'search')}
                >
                  <Play size={18} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="import-maybe">
        <h2 id="import-maybe">Похоже: {groups.ambiguous.length}</h2>
        {groups.ambiguous.length === 0 ? (
          <p className="muted">Нет спорных позиций.</p>
        ) : (
          <ul className="import-list">
            {groups.ambiguous.map((e) => (
              <li key={e.index} className="import-row import-row--block">
                <fieldset className="import-pick">
                  <legend>В списке: {fmt(e.item)}</legend>
                  {e.candidates!.map((c) => (
                    <div key={c.id} className="import-pick__option">
                      <label className="check">
                        <input
                          type="radio"
                          name={`pick-${e.index}`}
                          checked={current.picks[e.index] === c.id}
                          onChange={() =>
                            onState({ ...current, picks: { ...current.picks, [e.index]: c.id } })
                          }
                        />
                        <span>{trackLabel(c)}</span>
                      </label>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Прослушать: ${trackLabel(c)}`}
                        onClick={() => playCatalogTracks([c], 0, 'search')}
                      >
                        <Play size={18} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                  <label className="check">
                    <input
                      type="radio"
                      name={`pick-${e.index}`}
                      checked={current.picks[e.index] == null}
                      onChange={() =>
                        onState({ ...current, picks: { ...current.picks, [e.index]: null } })
                      }
                    />
                    <span>Пропустить</span>
                  </label>
                </fieldset>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="import-missing">
        <h2 id="import-missing">Не найдено: {groups.missing.length}</h2>
        {groups.missing.length === 0 ? (
          <p className="muted">Все позиции нашлись.</p>
        ) : (
          <ul className="import-list import-list--missing">
            {groups.missing.map((e) => (
              <li key={e.index} className="import-row muted">
                {fmt(e.item)}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="toolbar import-footer">
        <button type="button" className="btn btn--ghost" onClick={onBack}>
          Назад
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={selectedCount === 0}
          onClick={onNext}
        >
          Далее: {countLabel(selectedCount, ['трек', 'трека', 'треков'])}
        </button>
      </div>
    </div>
  );
}
