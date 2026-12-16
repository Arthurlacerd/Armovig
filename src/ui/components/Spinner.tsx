export function LoadingScreen({ message = 'Carregando…' }: { message?: string }) {
  return (
    <div className="center-screen" role="status" aria-live="polite">
      <div>
        <div className="spinner" aria-hidden="true" />
        <p className="muted">{message}</p>
      </div>
    </div>
  );
}
