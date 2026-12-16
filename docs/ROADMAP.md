# Roadmap — ERP ARMOVIG

| Fase                     | Escopo                                                                                                                                                                                          | Status                               | Depende de                                                        |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------- |
| **1 — Fundação**         | Repositório, design system, navegação, IndexedDB + migrações, autenticação local + recuperação, auditoria, backup/restauração cifrados, PWA offline                                             | **Concluída — aguardando validação** | B8, B9 (aprovados)                                                |
| 2 — Cadastros            | Empresa/configuração, clientes, cargos, funcionários (CPF único com índice cego, documentos e alertas), contratos, postos com endereço/coordenadas, mapa + lista com degradação offline, anexos | Não iniciada                         | Validação da Fase 1; dados oficiais da empresa (podem vir depois) |
| 3 — Operação             | Modelos de escala, alocações, escalas programadas (valor congelado), substituições, execução, frequência, ocorrências, cobertura                                                                | Não iniciada                         | Fase 2; **B1, B2, B3, B4, B6**                                    |
| 4 — Remuneração          | Obrigação idempotente por escala validada, pagamentos individuais/agrupados/parciais, estornos, adiantamentos e descontos                                                                       | Não iniciada                         | Fase 3; **B2, B4, B5, B6, B7**                                    |
| 5 — Financeiro comercial | Recebíveis, recebimentos parciais, despesas, contas a pagar, fluxo de caixa, análise por posto/cliente                                                                                          | Não iniciada                         | Fases 2 e 4                                                       |
| 6 — Gestão               | Dashboard, mapas, relatórios, exportações PDF/XLSX/CSV, alertas                                                                                                                                 | Não iniciada                         | Fases 2–5                                                         |
| 7 — Estabilização        | Segurança/LGPD, suíte completa, acessibilidade, performance, documentação final                                                                                                                 | Não iniciada                         | Todas                                                             |

Critérios de aceite por fase: ver `00_ANALISE_INICIAL.md §7` e `TEST_PLAN.md`.

## Próximos passos (após validação da Fase 1)

1. Validação da fundação pela Central de Comando.
2. Respostas a B1–B7 (`BUSINESS_RULES.md §2`) — necessárias antes das Fases 3 e 4.
3. Logotipo oficial (`BRAND.md`).
4. Início da Fase 2, mediante autorização.
