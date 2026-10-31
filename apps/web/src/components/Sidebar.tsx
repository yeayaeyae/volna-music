import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowDownToLine, HardDrive, Home, Library, Search, X } from 'lucide-react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../auth/useAuth';
import { playCatalogTracks } from '../catalog/playback';
import { artistLine } from '../catalog/playerTrack';
import { useRecent } from '../catalog/recent';
import { myPlaylistsQuery } from '../library/queries';
import { Link, NavLink } from './TransitionLink';
import { useModal } from './useModal';

const navItems: {
  to: string;
  label: string;
  fullName?: string;
  end: boolean;
  Icon: typeof Home;
}[] = [
  { to: '/', label: 'Главная', end: true, Icon: Home },
  { to: '/search', label: 'Поиск', end: false, Icon: Search },
  { to: '/collection', label: 'Коллекция', end: false, Icon: Library },
  // короткая подпись для узкой навигации; доступное имя полнее и содержит видимый текст (WCAG 2.5.3)
  { to: '/local', label: 'Файлы', fullName: 'Мои файлы', end: false, Icon: HardDrive },
  { to: '/import', label: 'Перенос', end: false, Icon: ArrowDownToLine },
];

/** Сколько плейлистов и недавних треков показываем под навигацией. */
const SIDEBAR_ITEMS = 8;

/** Вошедшему - «Мои плейлисты» (со ссылкой «Все»), гостю - «Недавно слушали» из localStorage, если есть. */
function SidebarLists({ onNavigate }: { onNavigate?: (() => void) | undefined }) {
  const { isAuthed } = useAuth();
  const playlists = useInfiniteQuery({ ...myPlaylistsQuery(), enabled: isAuthed });
  const recent = useRecent();

  if (isAuthed) {
    const items = (playlists.data?.pages.flatMap((p) => p.items) ?? []).slice(0, SIDEBAR_ITEMS);
    if (items.length === 0) return null;
    return (
      <section className="sidebar-block" aria-labelledby="sidebar-playlists">
        <div className="sidebar-block__head">
          <h2 id="sidebar-playlists" className="sidebar-block__title">
            Мои плейлисты
          </h2>
          <Link
            to="/collection?tab=playlists"
            className="sidebar-block__all"
            {...(onNavigate && { onClick: onNavigate })}
          >
            Все
          </Link>
        </div>
        <ul className="sidebar-block__list">
          {items.map((p) => (
            <li key={p.id}>
              <Link
                to={`/playlist/${p.id}`}
                className="sidebar-block__item"
                title={p.title}
                {...(onNavigate && { onClick: onNavigate })}
              >
                {p.title}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  const tracks = recent.slice(0, SIDEBAR_ITEMS);
  if (tracks.length === 0) return null;
  return (
    <section className="sidebar-block" aria-labelledby="sidebar-recent">
      <div className="sidebar-block__head">
        <h2 id="sidebar-recent" className="sidebar-block__title">
          Недавно слушали
        </h2>
      </div>
      <ul className="sidebar-block__list">
        {tracks.map((t, i) => (
          <li key={t.id}>
            <button
              type="button"
              className="sidebar-block__item"
              title={`${t.title} — ${artistLine(t)}`}
              aria-label={`Послушать снова: ${t.title} — ${artistLine(t)}`}
              onClick={() => playCatalogTracks(tracks, i, 'history')}
            >
              {t.title}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SidebarNav({ iconsOnly, onNavigate }: { iconsOnly: boolean; onNavigate?: () => void }) {
  return (
    <nav className="nav" aria-label="Основная навигация">
      {navItems.map(({ to, label, fullName, end, Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className="nav-link"
          {...(fullName && { 'aria-label': fullName })}
          {...(onNavigate && { onClick: onNavigate })}
          {...(iconsOnly && { title: label })}
        >
          <Icon size={20} aria-hidden="true" />
          <span className="nav-link__label">{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

function Logo() {
  return (
    <div className="logo">
      <span className="logo__full">Volna</span>
      <span className="logo__mark" aria-hidden="true">
        V
      </span>
    </div>
  );
}

/** Постоянная боковая панель (десктоп; на телефоне та же панель становится нижней навигацией). */
export function Sidebar({ collapsed }: { collapsed: boolean }) {
  return (
    <aside id="sidebar" className="sidebar">
      <Logo />
      <SidebarNav iconsOnly={collapsed} />
      <SidebarLists />
    </aside>
  );
}

/** Шторка слева (узкие экраны): модальный диалог с затемнением. Закрывается Escape, кликом по фону, кнопкой. */
export function SidebarDrawer({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useModal(onClose, closeRef);

  return createPortal(
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        id="sidebar"
        className="sidebar sidebar--drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Меню"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sidebar__head">
          <Logo />
          <button
            ref={closeRef}
            type="button"
            className="icon-btn"
            aria-label="Закрыть меню"
            onClick={onClose}
          >
            <X size={22} aria-hidden="true" />
          </button>
        </div>
        <SidebarNav iconsOnly={false} onNavigate={onClose} />
        <SidebarLists onNavigate={onClose} />
      </aside>
    </div>,
    document.body,
  );
}
