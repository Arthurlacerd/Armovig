import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { PendingRecoveryKey } from '../../../infra/auth/authService';
import { PASSWORD_MIN_LENGTH } from '../../../infra/auth/passwordPolicy';
import { useServices } from '../../../app/ServicesContext';
import { useRequiredSession, useSession } from '../../../app/SessionContext';
import { Alert } from '../../../ui/components/Alert';
import { PasswordField, TextField } from '../../../ui/components/Field';
import { RecoveryKeyPanel } from '../../../ui/components/RecoveryKeyPanel';
import { errorMessage } from '../../../ui/errors';

export function SecuritySettings() {
  return (
    <>
      <InactivityCard />
      <ChangePasswordCard />
      <RecoveryKeyCard />
    </>
  );
}

function InactivityCard() {
  const services = useServices();
  const session = useRequiredSession();
  const { setInactivityMinutes } = useSession();
  const [minutes, setMinutes] = useState('');
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  useEffect(() => {
    services.settings.get().then((s) => setMinutes(String(s.inactivityLockMinutes)));
  }, [services]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const value = Number(minutes);
      const saved = await services.settings.update(session.adminName, {
        inactivityLockMinutes: value,
      });
      setInactivityMinutes(saved.inactivityLockMinutes);
      setMessage({ tone: 'success', text: 'Tempo de bloqueio atualizado.' });
    } catch (err) {
      setMessage({
        tone: 'danger',
        text: errorMessage(err) + ' Use um valor entre 1 e 120 minutos.',
      });
    }
  }

  return (
    <section className="card" aria-labelledby="inactivity-title">
      <div className="card-header">
        <div>
          <h2 id="inactivity-title">Bloqueio por inatividade</h2>
          <p>
            Sem interação pelo tempo definido, a sessão é bloqueada e as chaves saem da memória.
          </p>
        </div>
      </div>
      <form onSubmit={save}>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <TextField
          label="Minutos sem atividade"
          type="number"
          min={1}
          max={120}
          inputMode="numeric"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          style={{ maxWidth: 180 }}
        />
        <button className="btn btn-primary" type="submit">
          Salvar
        </button>
      </form>
    </section>
  );
}

function ChangePasswordCard() {
  const services = useServices();
  const session = useRequiredSession();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (next !== confirm) {
      setMessage({ tone: 'danger', text: 'A nova senha e a confirmação não conferem.' });
      return;
    }
    setBusy(true);
    try {
      await services.auth.changePassword(session, current, next);
      setCurrent('');
      setNext('');
      setConfirm('');
      setMessage({
        tone: 'success',
        text: 'Senha alterada. A chave de recuperação continua válida.',
      });
    } catch (err) {
      setMessage({ tone: 'danger', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="password-title">
      <div className="card-header">
        <div>
          <h2 id="password-title">Alterar senha</h2>
          <p>Os dados não são recifrados: apenas a proteção da chave mestra muda.</p>
        </div>
      </div>
      <form onSubmit={submit} noValidate>
        {message && <Alert tone={message.tone}>{message.text}</Alert>}
        <PasswordField
          label="Senha atual"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <PasswordField
          label="Nova senha"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoComplete="new-password"
          hint={`Mínimo de ${PASSWORD_MIN_LENGTH} caracteres.`}
        />
        <PasswordField
          label="Confirmar nova senha"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
        />
        <button className="btn btn-primary" type="submit" disabled={busy || !current || !next}>
          {busy ? 'Alterando…' : 'Alterar senha'}
        </button>
      </form>
    </section>
  );
}

function RecoveryKeyCard() {
  const services = useServices();
  const session = useRequiredSession();
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState<PendingRecoveryKey | null>(null);
  const pendingRef = useRef<PendingRecoveryKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  useEffect(() => () => pendingRef.current?.discard(), []);

  async function prepare(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const p = await services.auth.prepareRecoveryKeyRotation(session, password);
      pendingRef.current = p;
      setPending(p);
      setPassword('');
    } catch (err) {
      setMessage({ tone: 'danger', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!pending) return;
    setBusy(true);
    try {
      await pending.commit();
      pendingRef.current = null;
      setPending(null);
      setMessage({
        tone: 'success',
        text: 'Nova chave de recuperação ativa. A anterior não funciona mais.',
      });
    } catch (err) {
      setMessage({ tone: 'danger', text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="recovery-title">
      <div className="card-header">
        <div>
          <h2 id="recovery-title">Chave de recuperação</h2>
          <p>Gere uma nova chave se a atual foi perdida ou pode ter sido vista por outra pessoa.</p>
        </div>
      </div>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      {pending ? (
        <RecoveryKeyPanel
          recoveryKey={pending.recoveryKey}
          busy={busy}
          confirmLabel="Ativar nova chave"
          onConfirm={commit}
          onCancel={() => {
            pending.discard();
            pendingRef.current = null;
            setPending(null);
          }}
        />
      ) : (
        <form onSubmit={prepare}>
          <PasswordField
            label="Senha atual"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button className="btn" type="submit" disabled={busy || !password}>
            {busy ? 'Gerando…' : 'Gerar nova chave de recuperação'}
          </button>
        </form>
      )}
    </section>
  );
}
