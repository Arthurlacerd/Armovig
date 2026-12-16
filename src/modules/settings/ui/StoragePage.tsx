import { useEffect, useState } from 'react';
import type { StorageStatus } from '../../../infra/storage/storageService';
import { formatBytes } from '../../../infra/storage/storageService';
import { useServices } from '../../../app/ServicesContext';
import { Alert } from '../../../ui/components/Alert';

export function StoragePage() {
  const services = useServices();
  const [status, setStatus] = useState<StorageStatus | null>(null);

  useEffect(() => {
    services.storage.status().then(setStatus);
  }, [services]);

  async function requestPersistence() {
    await services.storage.requestPersistence();
    setStatus(await services.storage.status());
  }

  return (
    <section className="card" aria-labelledby="storage-title">
      <h2 id="storage-title">Armazenamento local</h2>
      <p className="muted">
        Os dados ficam no IndexedDB deste navegador, neste dispositivo. Não há cópia em servidor.
      </p>
      {status && (
        <>
          {status.persisted === true ? (
            <Alert tone="success" title="Armazenamento persistente concedido">
              O navegador não deve apagar estes dados automaticamente por falta de espaço.
            </Alert>
          ) : (
            <Alert tone="warning" title="Armazenamento não persistente">
              <p>
                O navegador pode apagar os dados em situações de pouco espaço ou limpeza de dados de
                sites. Instale o app (Adicionar à tela inicial) e exporte backups com frequência.
              </p>
              <button className="btn" type="button" onClick={requestPersistence}>
                Solicitar armazenamento persistente
              </button>
            </Alert>
          )}
          <dl className="kv">
            <dt>Espaço utilizado</dt>
            <dd>{formatBytes(status.usageBytes)}</dd>
            <dt>Cota disponível</dt>
            <dd>{formatBytes(status.quotaBytes)}</dd>
          </dl>
        </>
      )}
      <Alert tone="info" title="Importante">
        Limpar os dados de navegação deste site, desinstalar o navegador ou trocar de dispositivo
        apaga o banco local. Somente o backup exportado permite recuperar os dados.
      </Alert>
    </section>
  );
}
