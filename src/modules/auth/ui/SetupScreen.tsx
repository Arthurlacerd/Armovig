import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { PendingRecoveryKey, Session } from '../../../infra/auth/authService';
import { PASSWORD_MIN_LENGTH } from '../../../infra/auth/passwordPolicy';
import { useServices } from '../../../app/ServicesContext';
import { Alert } from '../../../ui/components/Alert';
import { PasswordField, TextField } from '../../../ui/components/Field';
import { RecoveryKeyPanel } from '../../../ui/components/RecoveryKeyPanel';
import { errorMessage } from '../../../ui/errors';
import { AuthLayout } from './AuthLayout';

/** Configuração inicial: administrador único + senha + chave de recuperação (B8). */
export function SetupScreen({
  onCompleted,
  onRestoreRequested,
}: {
  onCompleted: (session: Session) => void;
  onRestoreRequested: () => void;
}) {
  const services = useServices();
  const [name, setName] = useState('');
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
      const prepared = await services.auth.prepareSetup({ displayName: name, password });
      pendingRef.current = prepared;
      setPending(prepared);
      setPassword('');
      setConfirm('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmKey() {
    if (!pending) return;
    setBusy(true);
    try {
      const session = await pending.commit();
      pendingRef.current = null;
      await services.storage.requestPersistence();
      onCompleted(session);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <AuthLayout
        title="Chave de recuperação"
        subtitle="Etapa final: guarde a chave antes de concluir."
        step={{ current: 2, total: 2 }}
        wide
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <RecoveryKeyPanel
          recoveryKey={pending.recoveryKey}
          busy={busy}
          confirmLabel="Concluir configuração"
          onConfirm={confirmKey}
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
      title="Configuração inicial"
      subtitle="Crie a conta administrativa deste dispositivo. Os dados ficam somente aqui."
      step={{ current: 1, total: 2 }}
    >
      <form onSubmit={submit} noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <TextField
          label="Nome do administrador"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          required
          hint="Usado para identificar as ações na auditoria."
        />
        <PasswordField
          label="Senha"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          required
          hint={`Mínimo de ${PASSWORD_MIN_LENGTH} caracteres. Prefira uma frase longa.`}
        />
        <PasswordField
          label="Confirmar senha"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          required
        />
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Protegendo…' : 'Continuar'}
        </button>
      </form>
      <div className="auth-links">
        <span className="subtle">Já tem um backup ARMOVIG?</span>
        <button type="button" className="btn btn-ghost" onClick={onRestoreRequested}>
          Restaurar de um backup
        </button>
      </div>
    </AuthLayout>
  );
}
