import { NavLink, Outlet } from 'react-router';
import { MiniPlayer } from './MiniPlayer';

const navItems = [
  { to: '/', label: 'Главная', end: true },
  { to: '/search', label: 'Поиск', end: false },
  { to: '/collection', label: 'Коллекция', end: false },
];

export function Layout() {
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="logo">Volna</div>
        <nav className="nav" aria-label="Основная навигация">
          {navItems.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className="nav-link">
              {item.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <main className="content">
        <Outlet />
      </main>
      <MiniPlayer />
    </div>
  );
}
