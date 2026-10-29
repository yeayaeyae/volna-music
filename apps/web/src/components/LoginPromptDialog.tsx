import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router';
import { useLoginPrompt } from '../player/loginPrompt';
import { useModal } from './useModal';

/**
 * «Войдите, чтобы сохранять музыку»: открывается, когда гость жмёт лайк, «в плейлист» и т. п.
 * Ссылка ведёт на /login с возвратом на текущую страницу.
 */
export function LoginPromptDialog() {
  const open = useLoginPrompt((s) => s.open);
  return open ? <Dialog /> : null;
}

function Dialog() {
  const hide = useLoginPrompt((s) => s.hide);
  const location = useLocation();
  const from = location.pathname + location.search;
  const loginRef = useRef<HTMLAnchorElement>(null);
  useModal(hide, loginRef);

  return createPortal(
    <div className="modal-backdrop" onClick={hide}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-prompt-title"
        aria-describedby="login-prompt-text"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="login-prompt-title">Войдите, чтобы сохранять музыку</h2>
        <p id="login-prompt-text" className="muted">
          Войдите, чтобы сохранять музыку — это бесплатно.
        </p>
        <div className="modal__actions">
          <button type="button" className="btn btn--secondary" onClick={hide}>
            Не сейчас
          </button>
          <Link
            ref={loginRef}
            className="btn btn--primary"
            to="/login"
            state={{ from }}
            onClick={hide}
          >
            Войти
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  );
}
