import { useCallback, useEffect, useState } from 'react';
import {
  type AppServices,
  createAppServices,
  inspectLocalDatabase,
} from '../infra/app/appServices';
import type { DatabaseInspection } from '../infra/db/database';
import { Alert } from '../ui/components/Alert';
import { LoadingScreen } from '../ui/components/Spinner';
import { errorMessage } from '../ui/errors';
import { AuthGate } from './AuthGate';
import { MigrationGate } from './MigrationGate';
import { ServicesContext } from './ServicesContext';
import { SessionProvider } from './SessionContext';
import { acquireSingleInstanceLock } from './singleInstance';
import { UpdatePrompt } from './UpdatePrompt';

type Boot =
  | { state: 'starting' }
  | { state: 'second-instance' }
  | { state: 'newer-database'; inspection: DatabaseInspection }
  | { state: 'migration-gate'; inspection: DatabaseInspection }
  | { state: 'ready'; services: AppServices }
  | { state: 'reload-required' }
  | { state: 'error'; message: string };

const APP_VERSION = __APP_VERSION__;

export function App() {
  const [boot, setBoot] = useState<Boot>({ state: 'starting' });

  const openServices = useCallback(async () => {
    const services = await createAppServices({ appVersion: APP_VERSION });
    services.onExternalVersionChange(() => setBoot({ state: 'reload-required' }));
    setBoot({ state: 'ready', services });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const lock = await acquireSingleInstanceLock();
      if (cancelled) return;
      if (lock === false) {
        setBoot({ state: 'second-instance' });
        return;
      }
      const inspection = await inspectLocalDatabase();
      if (cancelled) return;
      if (inspection.newerThanApp) setBoot({ state: 'newer-database', inspection });
      else if (inspection.requiresBackup) setBoot({ state: 'migration-gate', inspection });
      else await openServices();
    })().catch((err) => !cancelled && setBoot({ state: 'error', message: errorMessage(err) }));
    return () => {
      cancelled = true;
    };
  }, [openServices]);

  return (
    <>
      <BootView
        boot={boot}
        onContinueMigration={() =>
          openServices().catch((err) => setBoot({ state: 'error', message: errorMessage(err) }))
        }
      />
      <UpdatePrompt />
    </>
  );
}

function BootView({ boot, onContinueMigration }: { boot: Boot; onContinueMigration: () => void }) {
  switch (boot.state) {
    case 'starting':
      return <LoadingScreen message="Abrindo base de dados local…" />;
    case 'ready':
      return (
        <ServicesContext.Provider value={boot.services}>
          <SessionProvider>
            <AuthGate />
          </SessionProvider>
        </ServicesContext.Provider>
      );
    case 'migration-gate':
      return (
        <MigrationGate
          inspection={boot.inspection}
          appVersion={APP_VERSION}
          onContinue={onContinueMigration}
        />
      );
    case 'second-instance':
      return (
        <Blocker title="O ARMOVIG já está aberto em outra aba ou janela">
          Para proteger a integridade dos dados, apenas uma aba pode operar o sistema por vez. Feche
          esta aba e use a que já está aberta.
        </Blocker>
      );
    case 'newer-database':
      return (
        <Blocker title="Versão do aplicativo desatualizada">
          Os dados deste dispositivo usam o schema {boot.inspection.storedVersion}, mais novo que o
          suportado por esta versão ({boot.inspection.targetVersion}). Atualize o aplicativo; nenhum
          dado foi alterado.
        </Blocker>
      );
    case 'reload-required':
      return (
        <Blocker title="Atualização em andamento">
          A base de dados foi atualizada por outra janela. Recarregue a página para continuar.
        </Blocker>
      );
    case 'error':
      return <Blocker title="Não foi possível abrir a base de dados local">{boot.message}</Blocker>;
  }
}

function Blocker({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="center-screen">
      <div style={{ maxWidth: 560 }}>
        <Alert tone="warning" title={title} role="alert">
          <p>{children}</p>
        </Alert>
      </div>
    </div>
  );
}
