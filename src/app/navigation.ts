/** Estrutura global do ERP (Blueprint §4) e a fase em que cada área é entregue (§18). */
export interface NavItem {
  path: string;
  label: string;
  phase: number;
  description: string;
}

export const NAV_ITEMS: NavItem[] = [
  {
    path: '/dashboard',
    label: 'Dashboard',
    phase: 6,
    description: 'Visão geral operacional e financeira.',
  },
  {
    path: '/operacional',
    label: 'Operacional',
    phase: 3,
    description: 'Postos, escalas, alocações e cobertura.',
  },
  {
    path: '/funcionarios',
    label: 'Funcionários',
    phase: 2,
    description: 'Cadastro, documentação, perfil e histórico.',
  },
  {
    path: '/frequencia',
    label: 'Frequência',
    phase: 3,
    description: 'Registros de entrada, saída, intervalos e ocorrências.',
  },
  {
    path: '/contratos',
    label: 'Contratos e clientes',
    phase: 2,
    description: 'Relações comerciais, vigência, valores e serviços.',
  },
  {
    path: '/financeiro',
    label: 'Financeiro',
    phase: 5,
    description: 'Receitas, recebimentos, despesas, contas a pagar e fluxo de caixa.',
  },
  {
    path: '/pagamentos',
    label: 'Pagamentos',
    phase: 4,
    description: 'Obrigações por escala, pagamentos individuais/agrupados e adiantamentos.',
  },
  {
    path: '/relatorios',
    label: 'Relatórios',
    phase: 6,
    description: 'Consultas, indicadores e exportações.',
  },
];

export const SETTINGS_ITEM = { path: '/configuracoes', label: 'Configurações' };
