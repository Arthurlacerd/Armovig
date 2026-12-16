# ERP ARMOVIG — Análise inicial (pré-implementação)

Base: Blueprint v1.4 (16/12/2026). Nenhum código foi escrito. Aguardando validação das perguntas bloqueantes (seção 2) e da arquitetura (seções 3–7).

---

## 1. Resumo de entendimento

PWA **local-first**, empresa única, administrador único, sem backend e sem sincronização. Persistência em IndexedDB, com backup exportável como única forma de portabilidade. Oito módulos sobre uma base única: Postos, Funcionários, Clientes/Contratos, Escalas/Cobertura, Frequência (ponto lançado por gerente), Financeiro da empresa, **Remuneração por escala/Pagamentos/Adiantamentos** (módulo central) e Dashboard/Relatórios/Configurações.

Fluxo central: `ModeloEscala → EscalaProgramada → Execução → validação → ObrigaçãoFuncionário (idempotente) → Pagamento → AlocaçãoPagamento`. Pagamento agrupado é sempre de um único funcionário, pode ser parcial, com distribuição explícita confirmada pelo responsável. Adiantamento é entidade separada, com descontos vinculados a pagamentos.

Princípios inegociáveis: valores em centavos inteiros; datas/horas completas (virada de dia); nada é apagado (exclusão lógica + estorno por lançamento inverso auditado); auditoria em operações críticas; mapa/geocodificação nunca bloqueiam o ERP offline; geolocalização só por ação pontual e autorizada; nenhuma regra trabalhista/folha inventada.

Identidade visual: preto `#090A0E`, grafite `#202127`, dourado `#E9AE35`, branco `#F5F5F5`; logo apenas como referência (precisa de arquivo oficial).

## 2. Ambiguidades, riscos e perguntas bloqueantes

### Perguntas bloqueantes (impedem modelar corretamente)

| # | Pergunta | Por que bloqueia |
|---|----------|------------------|
| B1 | **Quais tipos de escala existem** (12x36, diária, extra, substituição…) e quais modelos iniciais cadastrar? | Define `ModeloEscala` e seeds. |
| B2 | **O valor varia por posto, contrato, função, dia, feriado, tipo de serviço?** A precedência proposta (contrato+posto → posto → modelo) está aprovada? | Define a tabela de preços e o "congelamento" do valor. |
| B3 | **Uma programação gera uma única execução ou várias?** | Define cardinalidade `EscalaProgramada→Execução` e a idempotência da obrigação. |
| B4 | **Política para falta, atraso, saída antecipada, hora adicional e troca de funcionário**: altera o valor acordado? Exige ajuste autorizado? | Define `ajustes autorizados` da obrigação. |
| B5 | **Escala parcialmente cumprida ou com divergência de horário**: paga proporcional, integral ou exige decisão manual? | Cálculo do valor devido. |
| B6 | **Arredondamento e tratamento de intervalos** (intervalo conta como hora trabalhada?). | Cálculo de duração. |
| B7 | **Regra padrão de distribuição em pagamento agrupado**: o sistema só *sugere* (ex.: mais antigas primeiro) e o usuário confirma? | Blueprint exige distribuição explícita; falta a sugestão padrão. |
| B8 | **Recuperação de acesso** com conta única e sem servidor: aceita "chave de recuperação" gerada na instalação, ou restauração via backup? | Segurança sem backdoor. |
| B9 | **Backup com senha** (cifrado) é obrigatório ou opcional? Quem guarda a senha? | Perda da senha = perda do backup. |

### Ambiguidades não bloqueantes (assumo o padrão indicado, salvo objeção)

- **Posto ↔ Contrato**: o blueprint admite 1:N ou associação explícita. *Proposta*: tabela de associação com vigência (`ContratoPosto`), mais flexível e evita migração futura.
- **Execução vs. Frequência**: registros de ponto (Módulo 05) e execução de escala (Módulo 07) se sobrepõem. *Proposta*: a execução pode **referenciar** registros de ponto e sugerir horários reais a partir deles, mas continua sendo lançamento próprio e validável.
- **Fuso horário**: *proposta* — guardar instante em UTC (ISO 8601) **mais** o fuso IANA do registro (`America/Sao_Paulo`), para virada de dia e horário de verão (se reintroduzido) ficarem corretos.
- **Modelo de duração de escala "12h 12:00–00:00"**: duração derivada de datas completas, nunca só `HH:mm`.
- **Cargos/funções, categorias e formas de pagamento**: tabelas configuráveis com seeds mínimos neutros.
- **Cancelar contrato "não gera cobranças futuras"**: sem recorrência automática de recebíveis na v1; recebíveis são gerados por ação explícita (gerar parcelas), respeitando a regra.

### Riscos

| Risco | Mitigação |
|-------|-----------|
| **Perda de dados**: IndexedDB pode ser limpo pelo navegador/usuário; sem sync. | `navigator.storage.persist()`, lembrete de backup com data do último, backup antes de migração, exportação fácil. É o maior risco do produto. |
| **Cota de armazenamento** com anexos (documentos/comprovantes). | Anexos em store separado, limite e compressão de imagem, estimativa de uso via Storage API, exportação do backup em arquivo único (ZIP). |
| **Segurança local**: dados pessoais, CPF, PIX em IndexedDB legível por quem tiver acesso ao dispositivo. | Senha como PBKDF2/Argon-like derivada; criptografia em repouso dos campos sensíveis (WebCrypto AES-GCM) avaliada como ADR; bloqueio por inatividade. Limite honesto: sem servidor, não há proteção contra quem controla o dispositivo desbloqueado. |
| **Autenticação puramente cliente** não é fronteira de segurança forte. | Documentar; usá-la como bloqueio de uso + chave de criptografia, não como controle de acesso de rede. |
| **Corrupção financeira** (dupla quitação, concorrência entre abas). | Transações IndexedDB únicas por operação composta; saldo derivado/verificado dentro da transação; trava de aba única (Web Locks) para escrita. |
| **Mapas offline**: tiles de mapa exigem internet. | Mapa online é aprimoramento; offline mostra listagem + coordenadas + link de rota. Cache de tiles é fora de escopo da v1. |
| **LGPD**: CPF, dados bancários, contato de emergência. | Minimização, retenção, exportação/eliminação por titular documentadas; ADR dedicada. |
| **Tratamento legal/contábil** não definido. | Nada de folha, encargos ou horas extras automatizados (regra 19). Somente valores acordados. |
| **Safari/iOS** limpa dados de sites sem uso (~7 dias) quando não instalado como PWA. | Orientar instalação como PWA e backup frequente. |

## 3. Proposta de stack e arquitetura (com justificativas)

> Observação: a consulta à documentação atualizada (Context7) falhou por erro de proxy nesta sessão. As escolhas abaixo são decisões de arquitetura; **as versões e APIs exatas serão verificadas contra a documentação oficial antes de usar**, na Fase 1.

| Camada | Escolha | Justificativa | Alternativa considerada |
|--------|---------|---------------|-------------------------|
| Linguagem | **TypeScript (strict)** | Tipos para dinheiro, IDs e estados reduzem erro financeiro; refatoração segura. | JS puro — descartado. |
| UI | **React + Vite** | Ecossistema maduro, build rápido, fácil de manter por qualquer dev. | Svelte/Vue — equivalentes; React tem mais mão de obra. |
| PWA/offline | **Service Worker via Workbox (vite-plugin-pwa)**, atualização com aviso "nova versão disponível" | Pré-cache do app shell, atualização segura sem trocar versão no meio de operação. | SW manual — mais frágil. |
| Persistência | **IndexedDB via Dexie** | Migrações versionadas, índices, transações simples; já é a decisão aprovada (IndexedDB). | `idb` puro (mais verboso); SQLite-WASM (mais pesado, fora da decisão). |
| Validação | **Zod** nos limites (formulários, import de backup) | Esquema único para tipos e validação. | Validação manual. |
| Dinheiro | Inteiros em centavos + módulo `Money` próprio (soma, rateio com resto determinístico) | Sem ponto flutuante; rateio testável. | Biblioteca externa de decimal — desnecessária. |
| Datas | `Temporal`-like utilitários sobre ISO 8601 + fuso IANA (biblioteca leve, decidida em ADR) | Virada de dia e duração. | `Date` cru — propenso a erro. |
| Estado de UI | React Query-like não necessário; **hooks + camada de use cases** | Dados locais; manter simples. | Redux — excessivo. |
| Roteamento | React Router (rotas por módulo, lazy) | Padrão. | — |
| Mapas | **Leaflet + OpenStreetMap**, carregado sob demanda, isolado em adaptador `MapProvider` | Open source, sem chave de API; falha = fallback para lista. Geocodificação atrás de interface (`Geocoder`), provedor trocável. Respeitar política de uso dos tiles OSM (uso leve; considerar provedor próprio se crescer). | Google Maps — exige chave/faturamento. |
| Exportações | PDF (jsPDF/pdfmake), XLSX (SheetJS ou ExcelJS), CSV nativo; carregados sob demanda | Previsto no blueprint. | — |
| Backup | JSON versionado + anexos em **ZIP**, checksum SHA-256, cifra opcional (WebCrypto AES-GCM + PBKDF2) | Integridade verificável; portabilidade fora do navegador. | Só JSON (anexos pesados inviabilizam). |
| Testes | **Vitest** (unit/integração, `fake-indexeddb`), **Playwright** (E2E, offline, viewports) | Cobre exigências da seção 17. | Jest — mais configuração. |
| Qualidade | ESLint, Prettier, `tsc --noEmit` no CI | Barreira mínima. | — |

### Camadas (conforme Seção 14)

```
UI (React)  →  Use cases (aplicação)  →  Domínio (regras puras)
                      ↓
              Repositórios (interfaces)  →  Persistência (Dexie/IndexedDB)
Serviços externos opcionais (Mapa, Geocoder) atrás de interfaces, nunca no caminho crítico.
```

Regras de dependência: UI nunca importa Dexie; domínio não importa nada de infraestrutura (testável sem navegador); use cases abrem a transação e coordenam repositórios.

ADRs a registrar: stack; Dexie vs `idb`; criptografia em repouso e recuperação de acesso; política de fuso/datas; estratégia de migrações; mapas/geocodificação; formato de backup; estratégia de anexos.

## 4. Modelo de dados e relacionamentos

Convenções: `id` UUID v7 (ordenável, estável) · `createdAt/updatedAt` ISO UTC · `deletedAt?` para exclusão lógica · valores em centavos (`...Cents: number` inteiro) · instantes como `...At` (UTC) + `tz` quando relevante · `version` em contratos/obrigações para preservar versões.

### Entidades (campos principais)

- **Company** (singleton): razão social/nome fantasia/CNPJ *(preenchidos só pelo usuário)*, endereço, contatos, parâmetros financeiros, tempo de inatividade.
- **AdminUser** (singleton): `passwordHash`, `salt`, `kdfParams`, `recoveryKeyHash`.
- **Client**: nome/razão, fantasia, documento (CPF/CNPJ), endereço, contato, cobrança, obs.
- **Contract**: `clientId`, número, assinatura, `startDate/endDate`, valor total/mensal (centavos), periodicidade, vencimento, condições, qtde prevista de funcionários, status, **`ContractVersion`** (snapshot ao alterar).
- **Post** (Posto): código automático, nome, `clientId`, endereço, `lat/lng`, referência, responsável local, horários, status. **ContractPost** (`contractId`, `postId`, vigência).
- **Employee**: dados pessoais/profissionais, CPF único (índice único sobre CPF normalizado), status (ativo/desligado/inativo), **EmployeePaymentData** (PIX/banco — store separado, candidato a criptografia), **CompensationHistory** (remuneração de referência com vigência).
- **Role/Cargo**, **Document** (tipo, validade) + **Attachment** (blob em store próprio).
- **Allocation**: `employeeId`, `postId`, `contractId`, `startDate/endDate`, obs.
- **ShiftModel** (ModeloEscala): nome/código, `startTime`, `endTime`, `crossesMidnight`, duração prevista, valor padrão (centavos), postos/contratos aplicáveis, status. **ShiftPriceRule** (`contractId?`, `postId?`, `shiftModelId`, valor, vigência) — precedência: contrato+posto › posto › modelo, regra aplicada registrada.
- **ScheduledShift**: `employeeId`, `postId`, `contractId`, `shiftModelId`, `startAt/endAt` previstos, **`agreedAmountCents` congelado**, `appliedPriceRuleRef`, status.
- **ShiftExecution**: `scheduledShiftId`, `actualStartAt/actualEndAt`, intervalos, duração, `launchedBy`, `validatedBy`, `validatedAt`, justificativas, ocorrências, status (Programada → … → Validada/Pendente de correção/Cancelada).
- **AttendanceRecord** (ponto): `employeeId`, `postId`, `scheduledShiftId?`, `type`, `occurredAt`, `origin`, `launchedBy`, `justification`, geolocalização opcional pontual. Ajustes = novo registro que referencia o original (`adjustsRecordId`).
- **Occurrence**: tipo, vínculo (funcionário/posto/execução), descrição.
- **Receivable** / **Receipt**; **Expense** (contas a pagar) / **ExpensePayment**; categorias.
- **EmployeeObligation**: `employeeId`, `executionId` (índice único → garante idempotência), `postId`, `contractId`, `referenceDate`, `originalAmountCents`, `adjustments[]`, `dueAmountCents`, `paidAmountCents`, `balanceCents`, status.
- **Payment**: `employeeId`, `totalCents`, `paidAt`, forma, comprovante, responsável, status (efetivado/estornado). **PaymentAllocation**: `paymentId`, `obligationId`, `amountCents`. Estorno = `PaymentReversal` + alocações inversas, nunca delete.
- **Advance**: funcionário, solicitado/aprovado/entregue, motivo, forma, competência, descontado, saldo, status. **AdvanceDiscount**: `advanceId`, `paymentId`, `amountCents`.
- **AuditLog**: `at`, `entity`, `entityId`, `action`, `before`, `after`, `justification`, `actor`.
- **BackupLog**, **Settings** (key/value tipado).

### Relacionamentos (Seção 13 + decisões)

`Client 1:N Contract` · `Contract N:N Post (ContractPost)` · `Employee 1:N Allocation / Post 1:N Allocation` · `ShiftModel 1:N ScheduledShift` · `ScheduledShift 1:0..1 ShiftExecution` *(pendente B3)* · `ShiftExecution(validada) 1:0..1 EmployeeObligation` · `Employee 1:N Obligation` · `Payment 1:N PaymentAllocation N:1 Obligation` · `Contract 1:N Receivable 1:N Receipt` · `Advance 1:N AdvanceDiscount`.

### Invariantes (testados no domínio)

1. `Σ PaymentAllocation.amount = Payment.total`; todas as obrigações do pagamento são do mesmo funcionário.
2. `0 ≤ paid ≤ due`; `balance = due − paid` (verificado dentro da transação).
3. Uma execução validada → no máximo uma obrigação (índice único `executionId`).
4. Alterar modelo/preço nunca muda `agreedAmountCents` de programações existentes.
5. Funcionário desligado/posto inativo: bloqueio de novas alocações/escalas; histórico intacto.
6. Estorno só por lançamento inverso, com justificativa e auditoria.

### Índices (Dexie)

`employeeId`, `postId`, `contractId`, `clientId`, `[employeeId+status]`, `[postId+startAt]`, `competence`, `occurredAt`, `status`, `cpf` (único), `executionId` (único em obrigação), `[entity+entityId]` na auditoria.

## 5. Estratégia IndexedDB, migrações, auditoria e backup

**IndexedDB**
- Acesso exclusivo por repositórios; operação composta = **uma transação** (`rw`) cobrindo todas as stores envolvidas (ex.: pagamento + alocações + atualização de saldos + auditoria). Falhou, nada é gravado.
- `navigator.storage.persist()` solicitado após o primeiro uso; painel de uso de armazenamento em Configurações.
- Web Locks para impedir duas abas gravando ao mesmo tempo.
- Anexos em store separado (`Blob`), referenciados por `attachmentId`.

**Migrações**
- Schema versionado (`db.version(n)`) com função de upgrade por versão, **somente aditivas** por padrão; migração destrutiva exige ADR e backup automático antes.
- Antes de migrar: o app oferece/gera backup e registra `BackupLog`; teste de migração N−1→N com dados semeados na suíte.
- Versão do schema gravada no backup; restauração de backup mais antigo executa migrações; mais novo é recusado com mensagem clara.

**Auditoria**
- `AuditLog` append-only (sem update/delete pela aplicação), escrito **na mesma transação** da operação.
- Cobre: criação/edição, alteração de valores, validação de escala, pagamento, estorno, adiantamento, restauração, mudança de endereço/coordenadas de posto, alteração de remuneração.
- Campos: usuário, data/hora, entidade, ID, ação, valor anterior/novo, justificativa quando aplicável. Dados sensíveis mascarados no diff.

**Backup/restauração**
- Arquivo único `.armovig-backup` (ZIP): `manifest.json` (formato, data, versão do app, versão do schema, contagens, SHA-256 por arquivo), `data/*.json`, `attachments/`. Cifra opcional (B9).
- Restauração: valida estrutura e checksum → mostra o que será **substituído** (contagens atual vs. backup) → exige confirmação explícita → faz backup automático do estado atual → restaura em transação → registra na auditoria.
- Lembrete de backup por dias desde o último; histórico de backups.
- Testes: restauração em perfil limpo e entre versões.

## 6. Estrutura de diretórios proposta

```
Armovig/
├─ README.md
├─ docs/
│  ├─ ARCHITECTURE.md  DATA_MODEL.md  BUSINESS_RULES.md
│  ├─ ROADMAP.md  TEST_PLAN.md  CHANGELOG.md
│  ├─ 00_ANALISE_INICIAL.md
│  └─ adr/  0001-stack.md  0002-dexie.md  0003-auth-e-criptografia.md ...
├─ public/                  # ícones PWA, manifest, logo oficial (quando recebido)
├─ src/
│  ├─ app/                  # bootstrap, rotas, providers, guarda de sessão
│  ├─ ui/                   # design system ARMOVIG: tokens, componentes, layout
│  ├─ modules/
│  │  ├─ posts/  employees/  clients-contracts/  scheduling/
│  │  ├─ attendance/  finance/  compensation/  dashboard-reports/  settings/
│  │  │   └─ (cada um: ui/ · usecases/ · domain/ · repository.ts)
│  ├─ domain/               # compartilhado: Money, DateRange, Shift, regras puras
│  ├─ infra/
│  │  ├─ db/                # Dexie, schema, migrações, transações
│  │  ├─ repositories/      # implementações
│  │  ├─ auth/  crypto/  backup/  audit/
│  │  └─ external/          # MapProvider, Geocoder (adaptadores opcionais)
│  ├─ pwa/                  # service worker, atualização
│  └─ shared/               # utils, tipos, i18n pt-BR
└─ tests/
   ├─ unit/  integration/  e2e/  fixtures/
```

## 7. Plano de implementação por fases (com critérios de aceite)

Uma fase por vez; ao final de cada uma: arquivos criados/alterados, testes executados e resultados, limitações, próxima etapa.

| Fase | Escopo | Depende de | Critérios de aceite |
|------|--------|-----------|---------------------|
| **1 — Fundação** | Repo/tooling, design system ARMOVIG, navegação responsiva, Dexie + migrações v1, login local + bloqueio por inatividade, auditoria, backup/restauração inicial, PWA shell | Respostas B8, B9 | App abre e instala offline; login funciona; migração testada; backup exportado e restaurado em perfil limpo; auditoria gravando; UI legível em celular/tablet/desktop |
| **2 — Cadastros** | Config da empresa, clientes, cargos, funcionários (CPF único, documentos/alertas), contratos, postos com endereço/coordenadas, mapa+lista com degradação offline | Fase 1 | Integridade referencial; desativar não apaga; mapa falha de forma controlada sem internet; documentos vencidos geram alerta |
| **3 — Operação** | Modelos de escala, alocações, escalas programadas (valor congelado), substituição, execução, frequência e ocorrências, cobertura/conflitos | Fase 2, **B1–B6** | Detecta conflitos e postos sem cobertura; virada de dia correta; ajuste de ponto exige justificativa e preserva original; alteração de modelo não muda valores antigos |
| **4 — Remuneração** | Validação → obrigação idempotente, pagamento individual/agrupado/parcial, estorno, adiantamentos e descontos | Fase 3, **B4, B5, B7** | Validada gera exatamente uma obrigação (reprocesso não duplica); sem pagar acima do saldo; sem dupla quitação; saldos e trilha de alocação corretos; estorno auditado |
| **5 — Financeiro comercial** | Recebíveis/recebimentos parciais, despesas, contas a pagar, fluxo de caixa, análise por posto/cliente | Fase 2 e 4 | Previsto ≠ realizado; recebimento parcial atualiza saldo; toda movimentação tem origem |
| **6 — Gestão** | Dashboard, mapa, relatórios, exportações PDF/XLSX/CSV, alertas | Fases 2–5 | Indicadores batem com os dados-fonte (teste de conciliação); exportações abrem corretamente |
| **7 — Estabilização** | Segurança/LGPD, suíte completa, acessibilidade, performance, backup/migração entre versões, documentação final | Todas | Critérios globais da Seção 21 atendidos com evidência de teste |

Primeira entrega (Fase 1) é independente das perguntas B1–B7; só B8/B9 precisam estar respondidas.

## 8. Plano de testes e critérios de aceite

| Nível | Foco | Ferramentas |
|-------|------|-------------|
| Unitários | Duração e virada de dia (10/12 12:00 → 11/12 00:00 = 12h), arredondamento (após B6), `Money` e rateio com resto, saldos, distribuição de pagamento agrupado, descontos de adiantamento, validações (CPF, datas), precedência de preço | Vitest |
| Integração | IndexedDB (`fake-indexeddb`): transações atômicas, rollback em falha, índice único de obrigação, migrações N−1→N, geração idempotente, estorno, auditoria na mesma transação | Vitest |
| Propriedades | Invariantes financeiras (somas, saldo ≥ 0, sem dupla quitação) com entradas aleatórias | fast-check |
| E2E | Cliente→contrato→posto→funcionário→escala→execução→validação→obrigação→pagamento individual e agrupado/parcial; concorrência (duas abas); backup→restauração | Playwright |
| Offline/PWA | Abrir app sem rede, cadastrar/consultar, registrar ponto; atualização do SW | Playwright (modo offline) |
| Mapas | Com internet e sem; falha do provedor não bloqueia nada | Playwright (bloqueio de rede) |
| Responsividade/A11y | Viewports celular, tablet, desktop; navegação por teclado, contraste (dourado sobre preto), rótulos | Playwright + axe |
| Segurança | Senha nunca em texto puro; bloqueio por inatividade; backup cifrado; sem logs com dados sensíveis | Revisão + testes |

**Critérios de aceite**: os 15 itens da Seção 21, cada um com teste automatizado ou roteiro manual registrado em `TEST_PLAN.md`. Nenhuma funcionalidade é declarada concluída sem evidência de teste.

---

## Próximo passo

Aguardo: (a) respostas às perguntas **B1–B9** (ao menos B8 e B9 para iniciar a Fase 1), (b) aprovação ou ajustes na stack e arquitetura, (c) o **logo oficial** em vetor/PNG de alta resolução e, quando houver, os dados oficiais da empresa. Não iniciarei a implementação antes dessa validação.
