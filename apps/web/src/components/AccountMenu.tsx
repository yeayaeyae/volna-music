import type { PublicUser } from '@volna/shared';
import { LogIn, LogOut, MapPin, Palette } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { logout } from '../auth/session';
import { useAuth } from '../auth/useAuth';

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((p) => [...p][0] ?? '');
  return letters.join('').toUpperCase() || '?';
}

export function Avatar({ user }: { user: Pick<PublicUser, 'displayName' | 'avatarUrl'> }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = user.avatarUrl && failedUrl !== user.avatarUrl;
  return (
    // инициалы рисуются через CSS (data-initials), а не текстом: у кнопки с aria-label «Аккаунт: Имя»
    // нет видимого текста, который мог бы расходиться с доступным именем (WCAG 2.5.3)
    <span
      className={showImage ? 'avatar' : 'avatar avatar--initials'}
      data-initials={initials(user.displayName)}
      aria-hidden="true"
    >
      {showImage && (
        <img
          src={user.avatarUrl ?? undefined}
          alt=""
          width={36}
          height={36}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailedUrl(user.avatarUrl)}
        />
      )}
    </span>
  );
}

/** Гость — кнопка «Войти»; пользователь — аватар с меню (имя, @username, «Оформление», «Выйти»). */
export function AccountMenu() {
  const { status, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (status === 'loading') {
    return <span className="account-placeholder" aria-hidden="true" />;
  }

  if (status === 'guest' || !user) {
    // на самих страницах входа и регистрации кнопка «Войти» только мешает
    if (location.pathname === '/login' || location.pathname === '/register') return null;
    const from = location.pathname + location.search;
    return (
      <Link className="btn btn--primary btn--sm" to="/login" state={{ from }}>
        <LogIn size={16} aria-hidden="true" /> Войти
      </Link>
    );
  }

  const onLogout = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await logout();
    setBusy(false);
    if (ok) {
      setOpen(false);
      navigate('/login', { replace: true });
    }
  };

  return (
    <div className="account" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="account__trigger"
        aria-label={`Аккаунт: ${user.displayName}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar user={user} />
      </button>
      {open && (
        <div id={panelId} className="account__panel" role="group" aria-label="Аккаунт">
          <div className="account__who">
            <strong className="account__name">{user.displayName}</strong>
            <span className="muted account__username">@{user.username}</span>
          </div>
          <Link to="/settings" className="account__item" onClick={() => setOpen(false)}>
            <Palette size={18} aria-hidden="true" /> Оформление
          </Link>
          <Link to="/memories" className="account__item" onClick={() => setOpen(false)}>
            <MapPin size={18} aria-hidden="true" /> Гео-память
          </Link>
          <button
            type="button"
            className="account__item"
            disabled={busy}
            onClick={() => void onLogout()}
          >
            <LogOut size={18} aria-hidden="true" /> {busy ? 'Выходим…' : 'Выйти'}
          </button>
        </div>
      )}
    </div>
  );
}
