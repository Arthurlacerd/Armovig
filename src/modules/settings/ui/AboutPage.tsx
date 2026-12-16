import { useEffect, useState } from 'react';
import type { InstallationInfo } from '../../../infra/db/records';
import { useServices } from '../../../app/ServicesContext';
import { formatDateTime } from '../../../domain/time';

export function AboutPage() {
  const services = useServices();
  const [installation, setInstallation] = useState<InstallationInfo>();

  useEffect(() => {
    services.settings.getInstallation().then(setInstallation);
  }, [services]);

  return (
    <section className="card" aria-labelledby="about-title">
      <h2 id="about-title">Sobre</h2>
      <dl className="kv">
        <dt>Aplicativo</dt>
        <dd>ARMOVIG ERP</dd>
        <dt>Versão</dt>
        <dd>{services.appVersion}</dd>
        <dt>Schema do banco</dt>
        <dd>{services.schemaVersion}</dd>
        <dt>Fase entregue</dt>
        <dd>1 — Fundação</dd>
        <dt>Instalação</dt>
        <dd className="mono">{installation?.installationId ?? '—'}</dd>
        <dt>Configurado em</dt>
        <dd>{installation ? formatDateTime(installation.createdAt) : '—'}</dd>
        <dt>Modo</dt>
        <dd>Local-first: empresa única, administrador único, sem servidor.</dd>
      </dl>
    </section>
  );
}
