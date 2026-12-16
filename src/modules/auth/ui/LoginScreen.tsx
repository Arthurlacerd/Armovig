import { type FormEvent, useEffect, useState } from 'react';
import type { Session } from '../../../infra/auth/authService';
import { ThrottledError } from '../../../infra/auth/errors';
import { useServices } from '../../../app/ServicesContext';
import type { LockReason } from '../../../app/SessionContext';
import { formatDateTime } from '../../../domain/time';
import { Alert } from '../../../ui/components/Alert';
import { PasswordField } from '../../../ui/components/Field';
import { errorMessage } from '../../../ui/errors';
import { AuthLayout } from './AuthLayout';

const LOCK_MESSAGES: Record<LockReason, string> = {
  manual: 'Sessão bloqueada.',
  inatividade: 'Sessão bloqueada por inatividade.',
  restauracao: 'Backup restaurado. Entre com a senha que estava vigente no backup.',
};

export function LoginScreen({
  onLoggedIn,
  onForgotPassword,
  lockReason,
}: {
  onLoggedIn: (session: Session) => void;
  onForgotPassword: () => void;
  lockReason: LockReason | null;
}) {
  const services = useServices();
  const [adminName, setAdminName] = useState<string>();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    services.auth
      .getAdminName()
      .then(setAdminName)
      .catch(() => undefined);
  }, [services]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = await services.auth.login(password);
      setPassword('');
      onLoggedIn(session);
    } catch (err) {
      setError(
        err instanceof ThrottledError
          ? `Muitas tentativas incorretas. Tente novamente após ${formatDateTime(err.until)}.`
          : errorMessage(err),
      );
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Entrar" subtitle={adminName ? `Administrador: ${adminName}` : undefined}>
      {lockReason && <Alert tone="info">{LOCK_MESSAGES[lockReason]}</Alert>}
      <form onSubmit={submit}>
        {error && <Alert tone="danger">{error}</Alert>}
        <PasswordField
          label="Senha"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
          required
        />
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || !password}>
          {busy ? 'Verificando…' : 'Entrar'}
        </button>
      </form>
      <div className="auth-links">
        <button type="button" className="btn btn-ghost" onClick={onForgotPassword}>
          Esqueci a senha — usar chave de recuperação
        </button>
      </div>
    </AuthLayout>
  );
}
