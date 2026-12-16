import { useState } from 'react';
import { downloadText } from '../download';
import { Alert } from './Alert';
import { Checkbox } from './Field';

/**
 * Exibe uma chave de recuperação recém-gerada e só libera a confirmação quando o
 * usuário declara que a guardou. A chave nunca é gravada em claro pelo sistema.
 */
export function RecoveryKeyPanel({
  recoveryKey,
  onConfirm,
  onCancel,
  confirmLabel = 'Concluir',
  busy = false,
}: {
  recoveryKey: string;
  onConfirm: () => void;
  onCancel?: () => void;
  confirmLabel?: string;
  busy?: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(recoveryKey);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function download() {
    downloadText(
      'armovig-chave-de-recuperacao.txt',
      [
        'ARMOVIG ERP — CHAVE DE RECUPERAÇÃO',
        '',
        recoveryKey,
        '',
        `Gerada em: ${new Date().toLocaleString('pt-BR')}`,
        'Guarde este arquivo fora deste dispositivo, em local seguro (ex.: impresso em cofre).',
        'Quem tiver esta chave pode redefinir a senha do administrador.',
      ].join('\n'),
    );
  }

  return (
    <div>
      <Alert tone="warning" title="Guarde esta chave agora">
        <p>
          Ela é a única forma de recuperar o acesso se a senha for esquecida. Ela não será exibida
          novamente e não pode ser recuperada pela ARMOVIG nem por qualquer outra pessoa.
        </p>
      </Alert>
      <div className="recovery-key" data-testid="recovery-key" aria-label="Chave de recuperação">
        {recoveryKey}
      </div>
      <div className="btn-row" style={{ marginBottom: 'var(--space-4)' }}>
        <button type="button" className="btn" onClick={copy}>
          {copied ? 'Copiada' : 'Copiar'}
        </button>
        <button type="button" className="btn" onClick={download}>
          Baixar arquivo .txt
        </button>
        <button type="button" className="btn" onClick={() => window.print()}>
          Imprimir
        </button>
      </div>
      <Checkbox checked={saved} onChange={setSaved}>
        Guardei a chave de recuperação em local seguro, fora deste dispositivo.
      </Checkbox>
      <div className="btn-row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!saved || busy}
          onClick={onConfirm}
        >
          {busy ? 'Salvando…' : confirmLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            Cancelar
          </button>
        )}
      </div>
    </div>
  );
}
