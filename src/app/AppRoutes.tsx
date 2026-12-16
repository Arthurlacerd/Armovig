import { Navigate, Route, Routes } from 'react-router';
import { AboutPage } from '../modules/settings/ui/AboutPage';
import { AuditPage } from '../modules/settings/ui/AuditPage';
import { BackupSettings } from '../modules/settings/ui/BackupSettings';
import { SecuritySettings } from '../modules/settings/ui/SecuritySettings';
import { SettingsLayout } from '../modules/settings/ui/SettingsLayout';
import { StoragePage } from '../modules/settings/ui/StoragePage';
import { ModulePlaceholder } from '../modules/placeholders/ui/ModulePlaceholder';
import { NAV_ITEMS } from './navigation';
import { Shell } from './Shell';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        {NAV_ITEMS.map((item) => (
          <Route key={item.path} path={item.path} element={<ModulePlaceholder item={item} />} />
        ))}
        <Route path="/configuracoes" element={<SettingsLayout />}>
          <Route index element={<Navigate to="seguranca" replace />} />
          <Route path="seguranca" element={<SecuritySettings />} />
          <Route path="backup" element={<BackupSettings />} />
          <Route path="auditoria" element={<AuditPage />} />
          <Route path="armazenamento" element={<StoragePage />} />
          <Route path="sobre" element={<AboutPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}
