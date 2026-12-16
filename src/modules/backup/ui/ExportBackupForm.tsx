import { type FormEvent, useState } from 'react';
import type { CreatedBackup } from '../../../infra/backup/backupService';
import { PASSWORD_MIN_LENGTH } from '../../../infra/auth/passwordPolicy';
import { Alert } from '../../../ui/components/Alert';
import { PasswordField } from '../../../ui/components/Field';
import { downloadText } from '../../../ui/download';
import { errorMessage } from '../../../ui/errors';

/**
 * Exporta backup cifrado (B9). A senha do backup é pedida a cada exportação e
 * não é armazenada: sem ela o arquivo não pode ser aberto por ninguém.
 */
export function ExportBackupForm({
  exportBackup,
  onExported,
  submitLabel = 'Exportar backup cifrado',
}: {
  exportBackup: (password: string) => Promise<CreatedBackup>;
  onExported?: (backup: CreatedBackup) => void;
  submitLabel?: string;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<CreatedBackup | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('As senhas do backup não conferem.');
      return;
    }
    setBusy(true);
    try {
      const backup = await exportBackup(password);
      downloadText(backup.fileName, backup.content, 'application/octet-stream');
      setDone(backup);
      setPassword('');
      setConfirm('');
      onExported?.(backup);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      {error && <Alert tone="danger">{error}</Alert>}
      {done && (
        <Alert tone="success" title="Backup exportado">
          <p>
            Arquivo <span className="mono">{done.fileName}</span> baixado. Guarde-o fora deste
            dispositivo e anote a senha em local seguro.
          </p>
        </Alert>
      )}
      <PasswordField
        label="Senha do backup"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
        hint={`Mínimo de ${PASSWORD_MIN_LENGTH} caracteres. Sem esta senha o backup não pode ser restaurado.`}
      />
      <PasswordField
        label="Confirmar senha do backup"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        autoComplete="new-password"
      />
      <button type="submit" className="btn btn-primary" disabled={busy || !password}>
        {busy ? 'Cifrando…' : submitLabel}
      </button>
    </form>
  );
}
