import { Menu, PanelLeft, Settings } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useNavigationSettled } from '../lib/viewTransition';
import { useMediaSession } from '../player/useMediaSession';
import { selectCurrentTrack, usePlayerStore } from '../player/playerStore';
import { usePlayerHotkeys } from '../player/usePlayerHotkeys';
import { GeoBootstrap } from '../geo/GeoBootstrap';
import { ToastHost } from '../toast/ToastHost';
import { AccountMenu } from './AccountMenu';
import { Footer } from './Footer';
import { LoginPromptDialog } from './LoginPromptDialog';
import { MiniPlayer } from './MiniPlayer';
import { ServiceStatus } from './ServiceStatus';
import { Sidebar, SidebarDrawer } from './Sidebar';

/** Шторка вместо постоянной панели: 721–899 px. До 720 px навигация живёт внизу экрана (мобильная раскладка). */
const DRAWER_QUERY = '(min-width: 721px) and (max-width: 899px)';

export function Layout() {
  // глобальные подключения плеера: Media Session и горячие клавиши
  useMediaSession();
  usePlayerHotkeys();
  useNavigationSettled();

  const { pathname } = useLocation();
  // пустой плеер скрыт: отступ под остров нужен контенту только когда он есть
  const hasTrack = usePlayerStore((s) => selectCurrentTrack(s) !== undefined);
  const drawerMode = useMediaQuery(DRAWER_QUERY);
  // «свёрнуто» относится к разделу, где панель свернули: в другом разделе она снова развёрнута.
  // Смена query и переходы внутри раздела (/collection → /collection?tab=…) разделом не считаются.
  const section = `/${pathname.split('/')[1] ?? ''}`;
  const [collapsedAt, setCollapsedAt] = useState<string | null>(null);
  const collapsed = collapsedAt === section;
  // шторка открыта на конкретной странице: переход на другую закрывает её без эффектов
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = drawerMode && openAt === pathname;
  const closeDrawer = useCallback(() => setOpenAt(null), []);

  function toggle() {
    if (drawerMode) {
      setOpenAt(open ? null : pathname);
      return;
    }
    setCollapsedAt(collapsed ? null : section);
  }

  const label = drawerMode ? 'Открыть меню' : collapsed ? 'Развернуть панель' : 'Свернуть панель';
  const Icon = drawerMode ? Menu : PanelLeft;

  return (
    <div className={`app${collapsed && !drawerMode ? ' app--collapsed' : ''}${hasTrack ? ' app--has-player' : ''}`}>
      <div className="app-bg" aria-hidden="true">
        <div className="app-bg__image" />
        <div className="app-bg__glow" />
        <div className="app-bg__dim" />
      </div>
      {!drawerMode && <Sidebar collapsed={collapsed} />}
      {open && <SidebarDrawer onClose={closeDrawer} />}
      <div className="main-col">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn sidebar-toggle"
            aria-label={label}
            title={label}
            aria-expanded={drawerMode ? open : !collapsed}
            aria-controls="sidebar"
            aria-haspopup={drawerMode ? 'dialog' : undefined}
            onClick={toggle}
          >
            <Icon size={22} aria-hidden="true" />
          </button>
          <span className="topbar__brand" aria-hidden="true">
            Volna
          </span>
          <div className="topbar__actions">
            <Link
              to="/settings"
              className="icon-btn"
              aria-label="Оформление"
              title="Оформление"
            >
              <Settings size={22} aria-hidden="true" />
            </Link>
            <AccountMenu />
          </div>
        </header>
        <main className="content">
          <div className="page" key={pathname}>
            <Outlet />
          </div>
          <Footer />
        </main>
        <ServiceStatus />
      </div>
      <GeoBootstrap />
      <ToastHost />
      <LoginPromptDialog />
      <MiniPlayer />
    </div>
  );
}
