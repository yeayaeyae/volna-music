import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModal } from '../components/useModal';
import type { GeoPrecision } from './types';

interface Props {
  busy: boolean;
  error: string | null;
  onEnable: (precision: GeoPrecision) => void;
  onCancel: () => void;
}

/**
 * Экран согласия (FEATURE_SOUNDTRACK §4.1). Окно разрешения браузера появляется только после «Включить»:
 * до этого момента геолокация не вызывается.
 */
export function GeoConsentDialog({ busy, error, onEnable, onCancel }: Props) {
  const [precision, setPrecision] = useState<GeoPrecision>('precise');
  const cancelRef = useRef<HTMLButtonElement>(null);
  useModal(onCancel, cancelRef);

  return createPortal(
    <div className="modal-backdrop" onClick={onCancel}>
      <div
        className="modal geo-consent"
        role="dialog"
        aria-modal="true"
        aria-labelledby="geo-consent-title"
        aria-describedby="geo-consent-text"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="geo-consent-title">Включить гео-память?</h2>
        <div id="geo-consent-text" className="muted">
          <p>
            Volna запомнит, где вы слушали музыку, и покажет это на карте. Эти данные видите только
            вы.
          </p>
          <ul className="geo-consent__list">
            <li>Место записывается только при засчитанном прослушивании (от 30 секунд).</li>
            <li>
              Точные координаты не хранятся: сервер сразу огрубляет их до ячейки сетки, а исходную
              точку не сохраняет.
            </li>
            <li>Фонового слежения нет: положение читается один раз в момент прослушивания.</li>
            <li>Можно задать домашние зоны, где ничего не записывается.</li>
            <li>В любой момент можно выгрузить свои данные или стереть всё одним нажатием.</li>
          </ul>
          <p>После нажатия «Включить» браузер спросит разрешение на доступ к положению.</p>
        </div>

        <fieldset className="field">
          <legend>Точность</legend>
          <div className="segmented">
            <label className="segmented__item">
              <input
                type="radio"
                name="geo-precision"
                checked={precision === 'precise'}
                onChange={() => setPrecision('precise')}
              />
              <span>≈150 м</span>
            </label>
            <label className="segmented__item">
              <input
                type="radio"
                name="geo-precision"
                checked={precision === 'approx'}
                onChange={() => setPrecision('approx')}
              />
              <span>Приблизительно ≈1 км</span>
            </label>
          </div>
        </fieldset>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="modal__actions">
          <button ref={cancelRef} type="button" className="btn btn--secondary" onClick={onCancel}>
            Не сейчас
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={busy}
            onClick={() => onEnable(precision)}
          >
            {busy ? 'Включаем…' : 'Включить'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
