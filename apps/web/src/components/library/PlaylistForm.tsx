import { useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage, isApiError } from '../../api/errors';
import { detailsToFieldErrors, TextField, type FieldErrors } from '../../auth/forms';
import {
  PLAYLIST_DESCRIPTION_MAX,
  PLAYLIST_TITLE_MAX,
  type CreatePlaylistInput,
} from '@volna/shared';
import { parsePlaylistForm, type PlaylistFormValues } from '../../library/playlists';
import { useModal } from '../useModal';

interface FormProps {
  initial?: Partial<PlaylistFormValues>;
  submitLabel: string;
  /** Бросает ошибку, если не удалось: форма покажет её и останется открытой. */
  onSubmit: (input: CreatePlaylistInput) => Promise<unknown>;
  onCancel: () => void;
  titleRef?: Ref<HTMLInputElement>;
}

const FIELDS = ['title', 'description', 'isPublic'] as const;

/** Поля плейлиста: название, описание, публичность. Используется в диалогах создания и правки. */
export function PlaylistForm({ initial, submitLabel, onSubmit, onCancel, titleRef }: FormProps) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [isPublic, setIsPublic] = useState(initial?.isPublic ?? false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const descId = useId();
  const descErrId = `${descId}-error`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const parsed = parsePlaylistForm({ title, description, isPublic });
    setFormError(null);
    if (!parsed.ok) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await onSubmit(parsed.input);
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) {
        const { fields, rest } = detailsToFieldErrors(err.details, FIELDS);
        setErrors(fields);
        setFormError(
          rest.length > 0
            ? rest.join('. ')
            : Object.keys(fields).length > 0
              ? null
              : errorMessage(err),
        );
      } else {
        setFormError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="playlist-form">
      <TextField
        label="Название"
        value={title}
        onChange={setTitle}
        maxLength={PLAYLIST_TITLE_MAX}
        required
        autoComplete="off"
        error={errors.title}
        inputRef={titleRef}
      />
      <div className="form-field">
        <label htmlFor={descId} className="form-field__label">
          Описание (необязательно)
        </label>
        <textarea
          id={descId}
          className="input input--area"
          rows={3}
          maxLength={PLAYLIST_DESCRIPTION_MAX}
          value={description}
          aria-invalid={!!errors.description}
          aria-describedby={errors.description ? descErrId : undefined}
          onChange={(e) => setDescription(e.target.value)}
        />
        {errors.description && (
          <p id={descErrId} className="form-field__error" role="alert">
            {errors.description}
          </p>
        )}
      </div>
      <label className="check-field">
        <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
        <span>Публичный плейлист: доступен всем по ссылке</span>
      </label>
      {formError && (
        <p className="hint hint--error" role="alert">
          {formError}
        </p>
      )}
      <div className="modal__actions">
        <button type="button" className="btn btn--secondary" onClick={onCancel}>
          Отмена
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? 'Сохраняем…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

interface DialogProps extends Omit<FormProps, 'titleRef'> {
  heading: string;
}

/** Модальное окно с формой плейлиста. Фокус — в поле названия, после закрытия возвращается на кнопку-источник. */
export function PlaylistFormDialog({ heading, ...form }: DialogProps) {
  const titleRef = useRef<HTMLInputElement>(null);
  useModal(form.onCancel, titleRef);
  const headingId = useId();

  return createPortal(
    <div className="modal-backdrop" onClick={form.onCancel}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={headingId}>{heading}</h2>
        <PlaylistForm {...form} titleRef={titleRef} />
      </div>
    </div>,
    document.body,
  );
}
