import { type ChangeEvent, type FormEvent, useState } from 'react';
import type { RestorePlan } from '../../../infra/backup/backupService';
import type { BackupEnvelope } from '../../../infra/backup/format';
import { useServices } from '../../../app/ServicesContext';
import { formatDateTime } from '../../../domain/time';
import { Alert } from '../../../ui/components/Alert';
import { PasswordField, TextField } from '../../../ui/components/Field';
import { errorMessage } from '../../../ui/errors';
import { ExportBackupForm } from './ExportBackupForm';

const TABLE_LABELS: Record<string, string> = {
  admin: 'Administrador',
  auditLog: 'Auditoria',
  backupLog: 'Histórico de backups',
  keyring: 'Chaveiro de acesso',
  meta: 'Configurações do sistema',
};
const CONFIRM_WORD = 'RESTAURAR';

/**
 * Restauração em etapas (Blueprint §16): validar arquivo → abrir com a senha →
 * mostrar o que será substituído → (se já houver dados) exigir backup do estado
 * atual → confirmação explícita → restauração atômica.
 */
export function RestoreWizard({
  mode,
  actor,
  onRestored,
  onCancel,
}: {
  mode: 'fresh' | 'replace';
  actor: string;
  onRestored: () => void;
  onCancel?: () => void;
}) {
  const services = useServices();
  const [fileName, setFileName] = useState('');
  const [envelope, setEnvelope] = useState<BackupEnvelope | null>(null);
  const [password, setPassword] = useState('');
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [current, setCurrent] = useState<Record<string, number>>({});
  const [safetyBackupDone, setSafetyBackupDone] = useState(mode === 'fresh');
  const [confirmText, setConfirmText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setEnvelope(null);
    setPlan(null);
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      // O serviço confere o tamanho antes de ler o conteúdo (limite de 64 MiB).
      const parsed = await services.backup.readFile(file);
      setFileName(file.name);
      setEnvelope(parsed);
    } catch (err) {
      setError(errorMessage(err));
      e.target.value = '';
    } finally {
      setBusy(false);
    }
  }

  async function openBackup(e: FormEvent) {
    e.preventDefault();
    if (!envelope) return;
    setBusy(true);
    setError(null);
    try {
      const opened = await services.backup.open(envelope, password);
      setCurrent(await services.backup.currentCounts());
      setPlan(opened);
      setPassword('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!plan) return;
    setBusy(true);
    setError(null);
    try {
      await services.backup.restore(plan, actor, fileName);
      onRestored();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const tableNames = plan
    ? [...new Set([...Object.keys(plan.backupCounts), ...Object.keys(current)])].sort()
    : [];

  return (
    <div className="stack">
      {error && <Alert tone="danger">{error}</Alert>}

      <section>
        <h3>1. Arquivo de backup</h3>
        <div className="field">
          <label htmlFor="backup-file">Selecione o arquivo .armovig-backup</label>
          <input
            id="backup-file"
            className="input"
            type="file"
            accept=".armovig-backup,application/json,application/octet-stream"
            onChange={onFile}
            disabled={busy}
            aria-describedby="backup-file-hint"
          />
          <span id="backup-file-hint" className="hint">
            Tamanho máximo: 64 MiB.
          </span>
        </div>
        {envelope && (
          <dl className="kv" aria-label="Dados do arquivo">
            <dt>Criado em</dt>
            <dd>{formatDateTime(envelope.header.createdAt)}</dd>
            <dt>Versão do app</dt>
            <dd>{envelope.header.appVersion}</dd>
            <dt>Versão do schema</dt>
            <dd>{envelope.header.schemaVersion}</dd>
            <dt>Proteção</dt>
            <dd>
              AES-256-GCM · PBKDF2-SHA256 ({envelope.header.kdf.iterations.toLocaleString('pt-BR')}{' '}
              iterações)
            </dd>
          </dl>
        )}
      </section>

      {envelope && !plan && (
        <form onSubmit={openBackup}>
          <h3>2. Senha do backup</h3>
          <PasswordField
            label="Senha do backup"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={busy || !password}>
            {busy ? 'Verificando integridade…' : 'Abrir e verificar backup'}
          </button>
        </form>
      )}

      {plan && (
        <section>
          <h3>2. O que será substituído</h3>
          <Alert tone="success" title="Backup íntegro">
            <p>Senha correta, assinatura AES-GCM e SHA-256 do conteúdo verificados.</p>
          </Alert>
          {!plan.auditChain.ok && (
            <Alert tone="warning" title="Auditoria do backup com divergência">
              <p>
                {plan.auditChain.reason} A restauração é possível, mas o fato ficará registrado.
              </p>
            </Alert>
          )}
          {plan.migratedFromVersion < plan.targetVersion && (
            <Alert tone="info">
              Backup do schema {plan.migratedFromVersion}; será convertido para o schema{' '}
              {plan.targetVersion}.
            </Alert>
          )}
          <p>
            Administrador no backup: <strong>{plan.adminName}</strong>. Após restaurar, use a senha
            (ou a chave de recuperação) que estava vigente quando o backup foi criado.
          </p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Conteúdo</th>
                  <th>Atual (será apagado)</th>
                  <th>No backup (será restaurado)</th>
                </tr>
              </thead>
              <tbody>
                {tableNames.map((name) => (
                  <tr key={name}>
                    <td>{TABLE_LABELS[name] ?? name}</td>
                    <td>{current[name] ?? 0}</td>
                    <td>{plan.backupCounts[name] ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {plan && !safetyBackupDone && (
        <section className="card">
          <h3>3. Backup do estado atual (obrigatório)</h3>
          <p className="muted">
            Antes de substituir, exporte um backup do que existe hoje neste dispositivo. Assim a
            operação pode ser desfeita.
          </p>
          <ExportBackupForm
            exportBackup={(pw) => services.backup.exportBackup(actor, pw)}
            onExported={() => setSafetyBackupDone(true)}
            submitLabel="Exportar backup do estado atual"
          />
        </section>
      )}

      {plan && safetyBackupDone && (
        <section>
          <h3>{mode === 'replace' ? '4' : '3'}. Confirmação</h3>
          <Alert tone="danger" title="Esta ação substitui todos os dados deste dispositivo">
            <p>Digite {CONFIRM_WORD} para confirmar.</p>
          </Alert>
          <TextField
            label={`Digite ${CONFIRM_WORD}`}
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            autoComplete="off"
          />
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy || confirmText.trim().toUpperCase() !== CONFIRM_WORD}
              onClick={restore}
            >
              {busy ? 'Restaurando…' : 'Restaurar backup'}
            </button>
            {onCancel && (
              <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
                Cancelar
              </button>
            )}
          </div>
        </section>
      )}

      {!plan && onCancel && (
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancelar
        </button>
      )}
    </div>
  );
}
