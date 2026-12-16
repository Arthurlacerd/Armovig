import { useEffect, useState } from 'react';
import { HashRouter } from 'react-router';
import { LoginScreen } from '../modules/auth/ui/LoginScreen';
import { RecoveryScreen } from '../modules/auth/ui/RecoveryScreen';
import { SetupScreen } from '../modules/auth/ui/SetupScreen';
import { AuthLayout } from '../modules/auth/ui/AuthLayout';
import { RestoreWizard } from '../modules/backup/ui/RestoreWizard';
import { LoadingScreen } from '../ui/components/Spinner';
import { AppRoutes } from './AppRoutes';
import { useServices } from './ServicesContext';
import { useSession } from './SessionContext';

type View = 'loading' | 'setup' | 'restore-fresh' | 'login' | 'recovery';

/** Decide entre configuração inicial, login/recuperação e o aplicativo autenticado. */
export function AuthGate() {
  const services = useServices();
  const { session, start, lastLockReason } = useSession();
  const [view, setView] = useState<View>('loading');

  useEffect(() => {
    if (session) return;
    services.auth.isInitialized().then((initialized) => setView(initialized ? 'login' : 'setup'));
  }, [services, session]);

  if (session) {
    return (
      <HashRouter>
        <AppRoutes />
      </HashRouter>
    );
  }

  switch (view) {
    case 'loading':
      return <LoadingScreen />;
    case 'setup':
      return (
        <SetupScreen onCompleted={start} onRestoreRequested={() => setView('restore-fresh')} />
      );
    case 'restore-fresh':
      return (
        <AuthLayout
          title="Restaurar de um backup"
          subtitle="Use um backup ARMOVIG para configurar este dispositivo com os dados existentes."
          wide
        >
          <RestoreWizard
            mode="fresh"
            actor="restauração inicial"
            onRestored={() => setView('login')}
            onCancel={() => setView('setup')}
          />
        </AuthLayout>
      );
    case 'login':
      return (
        <LoginScreen
          onLoggedIn={start}
          onForgotPassword={() => setView('recovery')}
          lockReason={lastLockReason}
        />
      );
    case 'recovery':
      return <RecoveryScreen onRecovered={start} onBack={() => setView('login')} />;
  }
}
