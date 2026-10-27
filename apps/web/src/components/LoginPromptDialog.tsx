import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation } from 'react-router';
import { useLoginPrompt } from '../player/loginPrompt';
import { useModal } from './useModal';

/**
 * «Войдите, чтобы слушать»: открывается, когда гость пытается запустить трек каталога.
 * Ссылки ведут на /login и /register с возвратом на текущую страницу.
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
        <h2 id="login-prompt-title">Войдите, чтобы слушать</h2>
        <p id="login-prompt-text" className="muted">
          Каталог открыт для всех, а воспроизведение доступно после входа. Свои файлы из раздела
          «Мои файлы» можно слушать и без аккаунта.
        </p>
        <div className="modal__actions">
          <button type="button" className="btn btn--secondary" onClick={hide}>
            Не сейчас
          </button>
          <Link className="btn btn--secondary" to="/register" state={{ from }} onClick={hide}>
            Зарегистрироваться
          </Link>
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
