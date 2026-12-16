import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { Wordmark } from '../ui/brand/Wordmark';
import { BackupReminder } from './BackupReminder';
import { NAV_ITEMS, SETTINGS_ITEM } from './navigation';
import { useServices } from './ServicesContext';
import { useRequiredSession, useSession } from './SessionContext';

function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function Shell() {
  const services = useServices();
  const session = useRequiredSession();
  const { lock } = useSession();
  const [navOpen, setNavOpen] = useState(false);
  const online = useOnline();

  const closeNav = () => setNavOpen(false);

  return (
    <div className={`shell ${navOpen ? 'nav-open' : ''}`}>
      <aside className="sidebar" id="sidebar" aria-label="Menu principal">
        <div className="sidebar-brand">
          <Wordmark />
        </div>
        <nav>
          <ul className="nav">
            {NAV_ITEMS.map((item) => (
              <li key={item.path}>
                <NavLink
                  to={item.path}
                  onClick={closeNav}
                  className={({ isActive }) => (isActive ? 'active' : '')}
                >
                  <span>{item.label}</span>
                  <span className="phase" aria-label={`prevista na fase ${item.phase}`}>
                    F{item.phase}
                  </span>
                </NavLink>
              </li>
            ))}
            <li>
              <NavLink
                to={SETTINGS_ITEM.path}
                onClick={closeNav}
                className={({ isActive }) => (isActive ? 'active' : '')}
              >
                <span>{SETTINGS_ITEM.label}</span>
              </NavLink>
            </li>
          </ul>
        </nav>
        <div className="sidebar-footer">Versão {services.appVersion} · Fase 1 (Fundação)</div>
      </aside>
      <div className="backdrop" onClick={() => setNavOpen(false)} aria-hidden="true" />
      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="btn btn-ghost menu-toggle"
              aria-controls="sidebar"
              aria-expanded={navOpen}
              onClick={() => setNavOpen((v) => !v)}
            >
              Menu
            </button>
            <span className={`status-dot ${online ? '' : 'offline'}`} data-testid="connectivity">
              {online ? 'Online' : 'Offline — operando localmente'}
            </span>
          </div>
          <div className="topbar-user">
            <span className="admin-name muted">{session.adminName}</span>
            <button type="button" className="btn" onClick={() => lock('manual')}>
              Bloquear
            </button>
          </div>
        </header>
        <BackupReminder />
        <main className="content" id="conteudo">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
