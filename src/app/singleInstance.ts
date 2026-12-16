/**
 * Garante uma única aba ativa do ERP por navegador (Web Locks API): evita duas
 * abas gravando ao mesmo tempo e consumindo o mesmo saldo duas vezes.
 * Retorna true se esta aba obteve o bloqueio; null se a API não existe.
 */
export function acquireSingleInstanceLock(name = 'armovig-erp-instancia'): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.locks
      .request(name, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(false);
          return undefined;
        }
        resolve(true);
        // Mantém o bloqueio enquanto a aba existir.
        return new Promise<void>(() => undefined);
      })
      .catch(() => resolve(null));
  });
}
