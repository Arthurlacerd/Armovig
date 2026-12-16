import { useCallback, useEffect, useState } from 'react';
import type { AuditVerification } from '../../../infra/audit/auditLog';
import type { AuditRecord } from '../../../infra/db/records';
import { useServices } from '../../../app/ServicesContext';
import { formatDateTime } from '../../../domain/time';
import { Alert } from '../../../ui/components/Alert';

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
            {verification.checked} registros verificados.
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
    </section>
  );
}

function AuditDetails({ item }: { item: AuditRecord }) {
  const parts: string[] = [];
  if (item.before !== undefined) parts.push(`antes: ${JSON.stringify(item.before)}`);
  if (item.after !== undefined) parts.push(`depois: ${JSON.stringify(item.after)}`);
  if (item.justification) parts.push(`justificativa: ${item.justification}`);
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
