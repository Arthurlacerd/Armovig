import { useCallback, useEffect, useState } from 'react';
import type { BackupLogRecord } from '../../../infra/db/records';
import { useServices } from '../../../app/ServicesContext';
import { useRequiredSession, useSession } from '../../../app/SessionContext';
import { formatDateTime } from '../../../domain/time';
import { Alert } from '../../../ui/components/Alert';
import { ExportBackupForm } from '../../backup/ui/ExportBackupForm';
import { RestoreWizard } from '../../backup/ui/RestoreWizard';

export function BackupSettings() {
  const services = useServices();
  const session = useRequiredSession();
  const { lock } = useSession();
  const [history, setHistory] = useState<BackupLogRecord[]>([]);
  const [restoring, setRestoring] = useState(false);

  const reload = useCallback(() => {
    services.backup.history().then(setHistory);
  }, [services]);
  useEffect(reload, [reload]);

  return (
    <>
      <section className="card" aria-labelledby="export-title">
        <div className="card-header">
          <div>
            <h2 id="export-title">Exportar backup</h2>
            <p>
              Arquivo único com todos os dados e configurações, cifrado com AES-256-GCM. É a única
              cópia fora do navegador: exporte com frequência e guarde em outro dispositivo.
            </p>
          </div>
        </div>
        <ExportBackupForm
          exportBackup={(pw) => services.backup.exportBackup(session.adminName, pw)}
          onExported={reload}
        />
      </section>

      <section className="card" aria-labelledby="restore-title">
        <div className="card-header">
          <div>
            <h2 id="restore-title">Restaurar backup</h2>
            <p>Substitui todos os dados deste dispositivo pelo conteúdo do backup.</p>
          </div>
        </div>
        {restoring ? (
          <RestoreWizard
            mode="replace"
            actor={session.adminName}
            onRestored={() => lock('restauracao')}
            onCancel={() => setRestoring(false)}
          />
        ) : (
          <button className="btn" type="button" onClick={() => setRestoring(true)}>
            Iniciar restauração
          </button>
        )}
      </section>

      <section className="card" aria-labelledby="history-title">
        <h2 id="history-title">Histórico</h2>
        {history.length === 0 ? (
          <Alert tone="warning">Nenhum backup exportado ainda.</Alert>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Operação</th>
                  <th>Arquivo</th>
                  <th className="hide-sm">SHA-256 do conteúdo</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td>{formatDateTime(h.at)}</td>
                    <td>{h.kind === 'export' ? 'Exportação' : 'Restauração'}</td>
                    <td className="mono">{h.fileName}</td>
                    <td className="mono subtle hide-sm">{h.contentSha256.slice(0, 16)}…</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
