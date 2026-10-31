import { useQueryClient } from '@tanstack/react-query';
import type { ImportApplyResult } from '@volna/shared';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { applyImport } from '../../import/api';
import { importErrorMessage } from '../../import/matching';
import { countLabel } from '../../lib/format';

/** Шаг 3: куда добавить (новый плейлист или «Нравится») и итог. */
export function ResultStep({
  trackIds,
  defaultName,
  onBack,
  onRestart,
  announce,
}: {
  trackIds: number[];
  defaultName: string;
  onBack: () => void;
  onRestart: () => void;
  announce: (message: string) => void;
}) {
  const base = useId();
  const client = useQueryClient();
  const [target, setTarget] = useState<'playlist' | 'likes'>('playlist');
  const [name, setName] = useState(defaultName);
  const [isPublic, setPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportApplyResult | null>(null);

  async function submit() {
    const title = name.trim();
    if (target === 'playlist' && (title.length < 1 || title.length > 100)) {
      setError('Название плейлиста: от 1 до 100 символов');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await applyImport({
        target,
        ...(target === 'playlist' && { playlistName: title }),
        isPublic: target === 'playlist' ? isPublic : false,
        trackIds,
      });
      setResult(res);
      announce(`Готово: добавлено ${res.added}, пропущено ${res.skipped}`);
      void client.invalidateQueries({ queryKey: ['my-playlists'] });
      void client.invalidateQueries({ queryKey: ['liked-tracks'] });
      void client.invalidateQueries({ queryKey: ['collection'] });
    } catch (e) {
      setError(importErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="import-done">
        <h2>Готово</h2>
        <p>
          Добавлено {result.added}, пропущено {result.skipped}
        </p>
        <div className="toolbar">
          {result.playlistId !== undefined ? (
            <Link className="btn btn--primary" to={`/playlist/${result.playlistId}`}>
              Открыть плейлист
            </Link>
          ) : (
            <Link className="btn btn--primary" to="/collection">
              Открыть «Нравится»
            </Link>
          )}
          <button type="button" className="btn btn--secondary" onClick={onRestart}>
            Перенести ещё
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="import-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <fieldset className="import-target">
        <legend>Куда добавить {countLabel(trackIds.length, ['трек', 'трека', 'треков'])}</legend>
        <label className="check">
          <input
            type="radio"
            name={`${base}-t`}
            checked={target === 'playlist'}
            onChange={() => setTarget('playlist')}
          />
          <span>Создать плейлист</span>
        </label>
        <label className="check">
          <input
            type="radio"
            name={`${base}-t`}
            checked={target === 'likes'}
            onChange={() => setTarget('likes')}
          />
          <span>Добавить в «Нравится»</span>
        </label>
      </fieldset>

      {target === 'playlist' && (
        <>
          <div className="form-field">
            <label className="form-field__label" htmlFor={`${base}-name`}>
              Название плейлиста
            </label>
            <input
              id={`${base}-name`}
              className="input"
              type="text"
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={isPublic}
              onChange={(e) => setPublic(e.target.checked)}
            />
            <span>Публичный плейлист</span>
          </label>
        </>
      )}

      {error && (
        <p className="hint hint--error import-error" role="alert">
          {error}
        </p>
      )}
      <div className="toolbar">
        <button type="button" className="btn btn--ghost" onClick={onBack} disabled={busy}>
          Назад
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? 'Переносим…' : 'Перенести'}
        </button>
      </div>
    </form>
  );
}
