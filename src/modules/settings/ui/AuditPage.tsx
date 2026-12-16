import { type ChangeEvent, type FormEvent, useCallback, useEffect, useState } from 'react';
import type { AuditAnchor, AuditVerification } from '../../../infra/audit/auditLog';
import type { BackupAuditCheck } from '../../../infra/backup/backupService';
import type { BackupEnvelope } from '../../../infra/backup/format';
import type { AuditRecord } from '../../../infra/db/records';
import { useServices } from '../../../app/ServicesContext';
import { formatDateTime } from '../../../domain/time';
import { Alert } from '../../../ui/components/Alert';
import { PasswordField } from '../../../ui/components/Field';
import { errorMessage } from '../../../ui/errors';

const PAGE_SIZE = 50;

export function AuditPage() {
  const services = useServices();
  const [items, setItems] = useState<AuditRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [verification, setVerification] = useState<AuditVerification | null>(null);
  const [verifying, setVerifying] = useState(false);

  const load = useCallback(() => {
    services.audit.list(page * PAGE_SIZE, PAGE_SIZE).then((r) => {
      setItems(r.items);
      setTotal(r.total);
    });
  }, [services, page]);
  useEffect(load, [load]);

  async function verify() {
    setVerifying(true);
    try {
      setVerification(await services.audit.verify());
    } finally {
      setVerifying(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <section className="card" aria-labelledby="audit-title">
      <div className="card-header">
        <div>
          <h2 id="audit-title">Auditoria</h2>
          <p>Registro permanente das operações críticas, encadeado por hashes SHA-256.</p>
        </div>
        <button className="btn" type="button" onClick={verify} disabled={verifying}>
          {verifying ? 'Verificando…' : 'Verificar integridade'}
        </button>
      </div>
      {verification &&
        (verification.ok ? (
          <Alert tone="success" title="Cadeia íntegra">
            <p>
              {verification.checked} registros verificados. <HeadLabel head={verification.head} />
            </p>
            <p className="subtle">
              A verificação local não detecta a remoção dos últimos registros. Para isso, use
              "Conferir com um backup" abaixo.
            </p>
          </Alert>
        ) : (
          <Alert tone="danger" title="Divergência na cadeia de auditoria">
            <p>
              {verification.reason} (registro nº {verification.brokenAtSeq}). Compare com o backup
              mais recente.
            </p>
          </Alert>
        ))}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Nº</th>
              <th>Data/hora</th>
              <th>Usuário</th>
              <th>Ação</th>
              <th className="hide-sm">Entidade</th>
              <th className="hide-sm">Detalhes</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{item.seq}</td>
                <td>{formatDateTime(item.at)}</td>
                <td>{item.actor}</td>
                <td className="mono">{item.action}</td>
                <td className="hide-sm">
                  {item.entity}
                  <div className="subtle mono">{item.entityId.slice(0, 18)}</div>
                </td>
                <td className="hide-sm subtle">
                  <AuditDetails item={item} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div
        className="btn-row"
        style={{ marginTop: 'var(--space-4)', justifyContent: 'space-between' }}
      >
        <span className="subtle">
          {total} registros · página {page + 1} de {pages}
        </span>
        <div className="btn-row">
          <button
            className="btn"
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => p - 1)}
          >
            Mais recentes
          </button>
          <button
            className="btn"
            type="button"
            disabled={page + 1 >= pages}
            onClick={() => setPage((p) => p + 1)}
          >
            Mais antigos
          </button>
        </div>
      </div>
      <AuditBackupCheck />
    </section>
  );
}

function HeadLabel({ head }: { head: AuditAnchor | null }) {
  if (!head) return <>Trilha vazia.</>;
  return (
    <>
      Último registro: nº {head.seq} · hash{' '}
      <span className="mono" title={head.hash}>
        {head.hash.slice(0, 16)}…
      </span>
    </>
  );
}

/**
 * Conferência externa (ADR 0008): compara a trilha local com a âncora de um
 * backup guardado fora do dispositivo. Detecta a remoção dos últimos registros.
 */
function AuditBackupCheck() {
  const services = useServices();
  const [envelope, setEnvelope] = useState<BackupEnvelope | null>(null);
  const [password, setPassword] = useState('');
  const [result, setResult] = useState<BackupAuditCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setResult(null);
    setEnvelope(null);
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      setEnvelope(await services.backup.readFile(file));
    } catch (err) {
      setError(errorMessage(err));
      e.target.value = '';
    } finally {
      setBusy(false);
    }
  }

  async function check(e: FormEvent) {
    e.preventDefault();
    if (!envelope) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await services.audit.verifyAgainstBackup(envelope, password));
      setPassword('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="stack"
      aria-labelledby="audit-backup-title"
      style={{ marginTop: 'var(--space-6)' }}
    >
      <div>
        <h3 id="audit-backup-title">Conferir com um backup</h3>
        <p className="subtle">
          Confirma que a trilha deste dispositivo contém, sem alterações, tudo o que estava
          registrado num backup guardado fora dele.
        </p>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="field">
        <label htmlFor="audit-backup-file">Arquivo de backup</label>
        <input
          id="audit-backup-file"
          className="input"
          type="file"
          accept=".armovig-backup,application/json,application/octet-stream"
          onChange={onFile}
          disabled={busy}
        />
      </div>
      {envelope && (
        <form onSubmit={check} className="stack">
          <PasswordField
            label="Senha do backup para conferência"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className="btn-row">
            <button type="submit" className="btn" disabled={busy || !password}>
              {busy ? 'Conferindo…' : 'Conferir trilha'}
            </button>
          </div>
        </form>
      )}
      {result && <BackupCheckResult result={result} />}
    </section>
  );
}

/**
 * Resultado da conferência (0.1.2): só `consistente` gera alerta de sucesso.
 * `nao_verificavel` é um aviso explícito: o backup não permite verificar a trilha.
 */
function BackupCheckResult({ result }: { result: BackupAuditCheck }) {
  const created = formatDateTime(result.backupCreatedAt);
  const { comparison, local } = result;
  switch (result.status) {
    case 'cadeia_local_invalida':
      return (
        <Alert tone="danger" title="Divergência na cadeia local">
          <p>
            {local.reason} (registro nº {local.brokenAtSeq}). A trilha deste dispositivo não se
            verifica; a comparação com o backup não pode confirmar a integridade.
          </p>
        </Alert>
      );
    case 'nao_verificavel':
      return (
        <Alert tone="warning" title="Não foi possível verificar a trilha com este backup">
          <p>{comparison.status === 'nao_verificavel' ? comparison.message : null}</p>
          <p className="subtle">
            Backup de {created}
            {result.legacyBackup ? ', gerado por versão anterior à 0.1.1 (sem âncora)' : ''}. Este
            resultado não confirma nem nega a integridade: use um backup mais recente, com registros
            de auditoria.
          </p>
        </Alert>
      );
    case 'truncada':
    case 'divergente':
      return (
        <Alert tone="danger" title="Trilha diverge do backup">
          <p>{comparison.status === result.status ? comparison.message : null}</p>
          <p className="subtle">Backup de {created}.</p>
        </Alert>
      );
    case 'consistente':
      return (
        <Alert tone="success" title="Trilha confere com o backup">
          <p>
            O backup de {created} registrava até o nº {comparison.anchor?.seq}; a trilha local
            contém esse registro sem alterações. <HeadLabel head={local.head} />
          </p>
          {result.legacyBackup && (
            <p className="subtle">
              Backup anterior à 0.1.1: a referência é o último registro da trilha contida nele,
              verificada antes da comparação.
            </p>
          )}
        </Alert>
      );
  }
}

function AuditDetails({ item }: { item: AuditRecord }) {
  const parts: string[] = [];
  if (item.before !== undefined) parts.push(`antes: ${JSON.stringify(item.before)}`);
  if (item.after !== undefined) parts.push(`depois: ${JSON.stringify(item.after)}`);
  if (item.justification) {
    const note = item.justificationRedacted ? ' (dados sensíveis removidos)' : '';
    parts.push(`justificativa${note}: ${item.justification}`);
  }
  if (parts.length === 0) return <>—</>;
  return (
    <details>
      <summary>ver</summary>
      <pre style={{ whiteSpace: 'pre-wrap', margin: 0 }} className="mono">
        {parts.join('\n')}
      </pre>
    </details>
  );
}
