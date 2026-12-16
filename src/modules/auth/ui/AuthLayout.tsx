import type { ReactNode } from 'react';
import { TAGLINE, Wordmark } from '../../../ui/brand/Wordmark';

export function AuthLayout({
  title,
  subtitle,
  children,
  wide = false,
  step,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  wide?: boolean;
  step?: { current: number; total: number };
}) {
  return (
    <main className="auth-screen">
      <section className={`auth-card ${wide ? 'wide' : ''}`} aria-labelledby="auth-title">
        <div className="auth-brand">
          <Wordmark size="lg" />
          <span className="tagline">{TAGLINE}</span>
        </div>
        {step && (
          <div className="steps" aria-label={`Etapa ${step.current} de ${step.total}`}>
            {Array.from({ length: step.total }, (_, i) => (
              <span key={i} className={i < step.current ? 'on' : ''} />
            ))}
          </div>
        )}
        <h1 id="auth-title">{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
        {children}
      </section>
    </main>
  );
}
