import { HardDrive, Home, Library, Palette, Search, X } from 'lucide-react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { NavLink } from './TransitionLink';
import { useModal } from './useModal';

const navItems = [
  { to: '/', label: 'Главная', end: true, Icon: Home },
  { to: '/search', label: 'Поиск', end: false, Icon: Search },
  { to: '/collection', label: 'Коллекция', end: false, Icon: Library },
  { to: '/local', label: 'Мои файлы', end: false, Icon: HardDrive },
  { to: '/settings', label: 'Оформление', end: false, Icon: Palette },
];

function SidebarNav({ iconsOnly, onNavigate }: { iconsOnly: boolean; onNavigate?: () => void }) {
  return (
    <nav className="nav" aria-label="Основная навигация">
      {navItems.map(({ to, label, end, Icon }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className="nav-link"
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
      </aside>
    </div>,
    document.body,
  );
}
