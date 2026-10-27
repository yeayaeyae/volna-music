import { HardDrive, Home, Library, Palette, Search } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { useMediaSession } from '../player/useMediaSession';
import { usePlayerHotkeys } from '../player/usePlayerHotkeys';
import { ToastHost } from '../toast/ToastHost';
import { AccountMenu } from './AccountMenu';
import { LoginPromptDialog } from './LoginPromptDialog';
import { MiniPlayer } from './MiniPlayer';
import { ServiceStatus } from './ServiceStatus';

const navItems = [
  { to: '/', label: 'Главная', end: true, Icon: Home },
  { to: '/search', label: 'Поиск', end: false, Icon: Search },
  { to: '/collection', label: 'Коллекция', end: false, Icon: Library },
  { to: '/local', label: 'Мои файлы', end: false, Icon: HardDrive },
  { to: '/settings', label: 'Оформление', end: false, Icon: Palette },
];

export function Layout() {
  // глобальные подключения плеера: Media Session и горячие клавиши
  useMediaSession();
  usePlayerHotkeys();

  return (
    <div className="app">
      <div className="app-bg" aria-hidden="true">
        <div className="app-bg__image" />
        <div className="app-bg__dim" />
      </div>
      <aside className="sidebar">
        <div className="logo">Volna</div>
        <nav className="nav" aria-label="Основная навигация">
          {navItems.map(({ to, label, end, Icon }) => (
            <NavLink key={to} to={to} end={end} className="nav-link">
              <Icon size={20} aria-hidden="true" />
              <span className="nav-link__label">{label}</span>
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="main-col">
        <header className="topbar">
          <span className="topbar__brand" aria-hidden="true">
            Volna
          </span>
          <AccountMenu />
        </header>
        <main className="content">
          <Outlet />
        </main>
        <ServiceStatus />
      </div>
      <ToastHost />
      <LoginPromptDialog />
      <MiniPlayer />
    </div>
  );
}
