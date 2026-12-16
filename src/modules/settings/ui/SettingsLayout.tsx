import { NavLink, Outlet } from 'react-router';

const TABS = [
  { to: 'seguranca', label: 'Segurança' },
  { to: 'backup', label: 'Backup e restauração' },
  { to: 'auditoria', label: 'Auditoria' },
  { to: 'armazenamento', label: 'Armazenamento' },
  { to: 'sobre', label: 'Sobre' },
];

export function SettingsLayout() {
  return (
    <>
      <header className="page-header">
        <h1>Configurações</h1>
        <p>
          Segurança, backup, auditoria e armazenamento. Dados da empresa e cadastros chegam na Fase
          2.
        </p>
      </header>
      <nav className="tabs" aria-label="Seções de configurações">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} className={({ isActive }) => (isActive ? 'active' : '')}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </>
  );
}
