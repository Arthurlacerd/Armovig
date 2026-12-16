import { type FormEvent, useState } from 'react';
import type { DatabaseInspection } from '../infra/db/database';
import { exportLegacyBackup } from '../infra/app/appServices';
import { AuthLayout } from '../modules/auth/ui/AuthLayout';
import { Alert } from '../ui/components/Alert';
import { PasswordField } from '../ui/components/Field';
import { downloadText } from '../ui/download';
import { errorMessage } from '../ui/errors';

/**
 * Bloqueia a atualização do banco quando há migração destrutiva pendente até que
 * um backup cifrado do estado atual seja exportado (Blueprint §14).
 */
export function MigrationGate({
  inspection,
  appVersion,
  onContinue,
}: {
  inspection: DatabaseInspection;
  appVersion: string;
  onContinue: () => void;
}) {
  const [adminPassword, setAdminPassword] = useState('');
  const [backupPassword, setBackupPassword] = useState('');
  const [exported, setExported] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const backup = await exportLegacyBackup(adminPassword, backupPassword, { appVersion });
      downloadText(backup.fileName, backup.content, 'application/octet-stream');
      setExported(backup.fileName);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Atualização do banco de dados" wide>
      <Alert tone="warning" title="Backup obrigatório antes de atualizar">
        <p>
          Esta versão altera a estrutura dos dados (schema {inspection.storedVersion} →{' '}
          {inspection.targetVersion}) de forma não reversível.
        </p>
        <ul>
          {inspection.pending.map((m) => (
            <li key={m.version}>{m.description}</li>
          ))}
        </ul>
      </Alert>
      {error && <Alert tone="danger">{error}</Alert>}
      {exported ? (
        <>
          <Alert tone="success" title="Backup exportado">
            <span className="mono">{exported}</span>
          </Alert>
          <button className="btn btn-primary" type="button" onClick={onContinue}>
            Continuar atualização
          </button>
        </>
      ) : (
        <form onSubmit={submit}>
          <PasswordField
            label="Senha do administrador"
            value={adminPassword}
            onChange={(e) => setAdminPassword(e.target.value)}
          />
          <PasswordField
            label="Senha do backup"
            value={backupPassword}
            onChange={(e) => setBackupPassword(e.target.value)}
            autoComplete="new-password"
          />
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Exportando…' : 'Exportar backup e prosseguir'}
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
