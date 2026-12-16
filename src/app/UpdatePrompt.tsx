import { useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Atualização segura do app: a nova versão só é ativada quando o usuário escolhe,
 * nunca no meio de uma operação.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW();

  // Aviso informativo: some sozinho para não cobrir botões em telas pequenas.
  useEffect(() => {
    if (!offlineReady) return;
    const timer = window.setTimeout(() => setOfflineReady(false), 5_000);
    return () => window.clearTimeout(timer);
  }, [offlineReady, setOfflineReady]);

  if (needRefresh) {
    return (
      <div className="toast-bar" role="status">
        <span>Nova versão disponível. Conclua o que está fazendo e atualize.</span>
        <div className="btn-row">
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => updateServiceWorker(true)}
          >
            Atualizar
          </button>
          <button className="btn btn-ghost" type="button" onClick={() => setNeedRefresh(false)}>
            Depois
          </button>
        </div>
      </div>
    );
  }
  if (offlineReady) {
    return (
      <div className="toast-bar" role="status" data-testid="offline-ready">
        <span>Aplicativo pronto para uso offline.</span>
        <button className="btn btn-ghost" type="button" onClick={() => setOfflineReady(false)}>
          Fechar
        </button>
      </div>
    );
  }
  return null;
}
