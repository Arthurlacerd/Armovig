import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useServices } from './ServicesContext';
import { formatDateTime } from '../domain/time';

/** Lembrete de backup: dias desde a última exportação (Blueprint §16). */
export function BackupReminder() {
  const services = useServices();
  const [state, setState] = useState<{ last?: string; overdue: boolean } | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([services.backup.lastExportAt(), services.settings.get()]).then(
      ([last, settings]) => {
        if (!alive) return;
        const overdue =
          !last || Date.now() - new Date(last).getTime() > settings.backupReminderDays * 86_400_000;
        setState({ last, overdue });
      },
    );
    return () => {
      alive = false;
    };
  }, [services]);

  if (!state?.overdue) return null;
  return (
    <div
      className="alert alert-warning"
      role="status"
      style={{ margin: 'var(--space-4) var(--space-5) 0' }}
    >
      <div>
        <div className="alert-title">
          {state.last
            ? `Último backup em ${formatDateTime(state.last)}`
            : 'Nenhum backup exportado ainda'}
        </div>
        Os dados existem apenas neste dispositivo.{' '}
        <Link to="/configuracoes/backup">Exportar backup cifrado agora</Link>.
      </div>
    </div>
  );
}
