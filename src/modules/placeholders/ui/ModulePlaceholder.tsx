import type { NavItem } from '../../../app/navigation';

/** Área prevista no Blueprint, ainda não implementada (Fase 1 entrega só a fundação). */
export function ModulePlaceholder({ item }: { item: NavItem }) {
  return (
    <>
      <header className="page-header">
        <h1>{item.label}</h1>
        <p>{item.description}</p>
      </header>
      <section className="card placeholder" aria-label={`${item.label}: não implementado`}>
        <div className="phase-tag">
          <span className="badge badge-gold">Fase {item.phase}</span>
        </div>
        <h2>Módulo ainda não implementado</h2>
        <p className="muted">
          Esta área será construída na Fase {item.phase}, após a validação da fundação e das regras
          de negócio pendentes.
        </p>
      </section>
    </>
  );
}
