import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { PendingRecoveryKey, Session } from '../../../infra/auth/authService';
import { ThrottledError } from '../../../infra/auth/errors';
import { PASSWORD_MIN_LENGTH } from '../../../infra/auth/passwordPolicy';
import { useServices } from '../../../app/ServicesContext';
import { formatDateTime } from '../../../domain/time';
import { Alert } from '../../../ui/components/Alert';
import { PasswordField, TextField } from '../../../ui/components/Field';
import { RecoveryKeyPanel } from '../../../ui/components/RecoveryKeyPanel';
import { errorMessage } from '../../../ui/errors';
import { AuthLayout } from './AuthLayout';

/** Recuperação de acesso sem servidor (B8): chave de recuperação → nova senha → nova chave. */
export function RecoveryScreen({
  onRecovered,
  onBack,
}: {
  onRecovered: (s: Session) => void;
  onBack: () => void;
}) {
  const services = useServices();
  const [key, setKey] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingRecoveryKey | null>(null);
  const pendingRef = useRef<PendingRecoveryKey | null>(null);

  useEffect(() => () => pendingRef.current?.discard(), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('As senhas não conferem.');
      return;
    }
    setBusy(true);
    try {
      const prepared = await services.auth.prepareRecovery(key, password);
      pendingRef.current = prepared;
      setPending(prepared);
      setKey('');
      setPassword('');
      setConfirm('');
    } catch (err) {
      setError(
        err instanceof ThrottledError
          ? `Muitas tentativas incorretas. Tente novamente após ${formatDateTime(err.until)}.`
          : errorMessage(err),
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmNewKey() {
    if (!pending) return;
    setBusy(true);
    try {
      const session = await pending.commit();
      pendingRef.current = null;
      onRecovered(session);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <AuthLayout
        title="Nova chave de recuperação"
        subtitle="A chave usada foi substituída por segurança. Guarde a nova chave para concluir."
        wide
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <RecoveryKeyPanel
          recoveryKey={pending.recoveryKey}
          busy={busy}
          confirmLabel="Concluir recuperação"
          onConfirm={confirmNewKey}
          onCancel={() => {
            pending.discard();
            pendingRef.current = null;
            setPending(null);
          }}
        />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Recuperar acesso"
      subtitle="Informe a chave de recuperação gerada na configuração e defina uma nova senha. Nenhum dado é perdido."
    >
      <form onSubmit={submit} noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <TextField
          label="Chave de recuperação"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          autoComplete="off"
          spellCheck={false}
          className="input mono"
          required
        />
        <PasswordField
          label="Nova senha"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          hint={`Mínimo de ${PASSWORD_MIN_LENGTH} caracteres.`}
          required
        />
        <PasswordField
          label="Confirmar nova senha"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          required
        />
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Verificando…' : 'Recuperar acesso'}
        </button>
      </form>
      <div className="auth-links">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          Voltar para o login
        </button>
      </div>
    </AuthLayout>
  );
}
