# Regras de negócio — ERP ARMOVIG

Status: **Fase 1 concluída (fundação)**. As regras operacionais e financeiras abaixo **não foram implementadas** e
**não serão automatizadas** até decisão formal do responsável pela empresa (Blueprint §19 e §20).

## 1. Decisões aprovadas

| ID     | Tema                  | Decisão                                                                                                                                                  | Origem                         |
| ------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| D1     | Armazenamento         | Local (IndexedDB), offline, backup exportável                                                                                                            | Blueprint §2                   |
| D2     | Usuários              | Administrador único local                                                                                                                                | Blueprint §2                   |
| D3     | Registro de ponto     | Lançado por gerente/responsável                                                                                                                          | Blueprint §2                   |
| D4     | Mapas                 | Mapa e listagem; mapa degrada sem internet                                                                                                               | Blueprint §2                   |
| D5     | Empresas              | Empresa única por instalação                                                                                                                             | Blueprint §2                   |
| D6     | Pagamento de escalas  | Individual ou agrupado (sempre de um único funcionário)                                                                                                  | Blueprint §2                   |
| D7     | Stack                 | TypeScript, React + Vite, PWA/Workbox, Dexie/IndexedDB, Zod, Leaflet/OSM, Vitest, Playwright                                                             | Central de Comando, 16/12/2026 |
| **B8** | Recuperação de acesso | Chave de recuperação local, gerada na configuração inicial; recupera o acesso administrativo **e** a chave dos dados, sem servidor, preservando os dados | Central de Comando, 16/12/2026 |
| **B9** | Backup                | Criptografia **obrigatória**: AES-256-GCM, derivação segura de chave (PBKDF2-SHA256) e verificação de integridade                                        | Central de Comando, 16/12/2026 |

### Regras implementadas na Fase 1 (decorrentes de B8/B9 e do Blueprint)

- R1 — Senha do administrador: mínimo de 10 caracteres; nunca armazenada; apenas protege a chave mestra.
- R2 — A chave de recuperação só é ativada após o usuário confirmar que a guardou.
- R3 — Usar a chave de recuperação redefine a senha **e** emite nova chave; a usada deixa de valer.
- R4 — Gerar nova chave de recuperação exige a senha atual e invalida a anterior.
- R5 — Após 5 tentativas incorretas (senha ou chave), novas tentativas aguardam 30 s, dobrando até 15 min.
- R6 — Bloqueio por inatividade configurável (1–120 min; padrão 10).
- R7 — Backup sempre cifrado com senha própria (mínimo de 10 caracteres), pedida a cada exportação e nunca armazenada.
- R8 — Restaurar sobre dados existentes exige exportar antes um backup do estado atual e digitar "RESTAURAR".
- R9 — Restauração é atômica (tudo ou nada) e registrada na auditoria.
- R10 — Backup de schema mais novo que o app é recusado; de schema anterior é convertido pelas migrações.
- R11 — Migração destrutiva só é aplicada após exportação de backup.
- R12 — Apenas uma aba do ERP opera por vez.

## 2. Perguntas pendentes (B1–B7) — para decisão do responsável pela empresa

As alternativas e recomendações abaixo são **sugestões técnicas para facilitar a decisão**, não regras adotadas.
Para cada pergunta, basta indicar a alternativa escolhida (ou descrever outra).

---

### B1 — Quais tipos de escala a ARMOVIG usa?

**Por que importa:** define o cadastro de modelos de escala (Módulo 07) e as telas de programação (Fase 3).

| Alternativa | Descrição                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| A           | Lista fixa definida agora (ex.: 12x36 diurna, 12x36 noturna, diária 8h, extra, cobertura/substituição) |
| B           | Modelos totalmente livres, cadastrados pelo administrador (nome, início, fim, duração, valor)          |
| C           | Modelos livres **com uma classificação obrigatória** (regular, extra, substituição, cobertura)         |

**Recomendação técnica:** C — dá flexibilidade sem perder a capacidade de relatório por tipo (ex.: quanto se
pagou em extras). **Precisamos também:** a lista dos modelos usados hoje (nome, horário, duração, valor), para
cadastrá-los como dados iniciais.

---

### B2 — O valor da escala varia? Por quais fatores? A precedência proposta está aprovada?

**Precedência proposta no Blueprint §11:** contrato+posto → posto → modelo.

| Alternativa | Descrição                                                                                |
| ----------- | ---------------------------------------------------------------------------------------- |
| A           | Valor único por modelo de escala                                                         |
| B           | Valor por modelo, com exceções por posto e por contrato+posto (precedência do Blueprint) |
| C           | Como B, mais adicionais por dia (domingo/feriado) e/ou por função                        |
| D           | Valor sempre digitado na programação (sem tabela)                                        |

**Recomendação técnica:** B como base. Se domingos/feriados ou função mudam o valor, indicar C e informar os
fatores e como se calculam (valor fixo adicional ou percentual). Em qualquer alternativa, o valor fica
**congelado na programação** (alterar o modelo não muda escalas já programadas — Blueprint §21).

---

### B3 — Uma escala programada pode gerar mais de uma execução?

| Alternativa | Descrição                                                                           |
| ----------- | ----------------------------------------------------------------------------------- |
| A           | Não: cada programação corresponde a exatamente uma execução (0..1)                  |
| B           | Sim: uma programação pode ter várias execuções (ex.: turno interrompido e retomado) |

**Recomendação técnica:** A. Turnos interrompidos são registrados como intervalos/ocorrências dentro da mesma
execução. Simplifica a regra "escala validada gera exatamente uma obrigação" (Blueprint §21).

---

### B4 — Política para falta, atraso, saída antecipada, hora adicional e troca de funcionário

| Situação                  | Alternativa A                                            | Alternativa B                                             | Alternativa C                                   |
| ------------------------- | -------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------- |
| Falta                     | Escala cancelada, sem obrigação                          | Obrigação zerada, registrada                              | —                                               |
| Atraso / saída antecipada | Não altera o valor; só ocorrência                        | Desconto proporcional automático                          | Ajuste **manual** autorizado, com justificativa |
| Hora adicional            | Não remunerada automaticamente                           | Valor/hora adicional cadastrado                           | Ajuste **manual** autorizado, com justificativa |
| Troca de funcionário      | Substituto assume a escala (obrigação para o substituto) | Escala original cancelada e nova criada para o substituto | —                                               |

**Recomendação técnica:** Falta → A; Atraso/saída e hora adicional → C (o sistema sinaliza a divergência e o
responsável decide o ajuste, que fica auditado); Troca → B (preserva o histórico de quem estava escalado e de
quem executou). **Nenhuma regra trabalhista é presumida.**

---

### B5 — Escala parcialmente cumprida ou com divergência de horário

| Alternativa | Descrição                                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------------------------ |
| A           | Paga integral se validada                                                                                    |
| B           | Paga proporcional às horas executadas, automaticamente                                                       |
| C           | Validação bloqueada até o responsável escolher: integral, proporcional ou valor ajustado (com justificativa) |

**Recomendação técnica:** C — o sistema calcula e mostra as opções, mas a decisão é humana e auditada.
**Precisamos também:** uma tolerância (ex.: até 10 min de diferença não conta como divergência).

---

### B6 — Arredondamento e tratamento de intervalos

| Tema                                 | Alternativa A                         | Alternativa B              | Alternativa C            |
| ------------------------------------ | ------------------------------------- | -------------------------- | ------------------------ |
| Arredondamento de duração            | Sem arredondamento (minuto exato)     | Para o minuto mais próximo | Por blocos (ex.: 15 min) |
| Arredondamento de valor proporcional | Centavo mais próximo (meio para cima) | Truncar                    | —                        |
| Intervalo                            | Conta como tempo trabalhado           | Não conta                  | Configurável por modelo  |

**Recomendação técnica:** duração sem arredondamento; valores ao centavo mais próximo (meio para cima),
sempre em centavos inteiros; intervalo configurável por modelo, com padrão "conta como trabalhado" para escalas
de 12h. Confirmar com a contabilidade.

---

### B7 — Distribuição padrão em pagamento agrupado (e periodicidade de pagamento)

O Blueprint exige distribuição **explícita e confirmada** (§11). A pergunta é qual **sugestão** o sistema
apresenta antes da confirmação.

| Alternativa | Descrição                                                  |
| ----------- | ---------------------------------------------------------- |
| A           | Obrigações mais antigas primeiro (por data de referência)  |
| B           | Quitar integralmente o maior número possível de obrigações |
| C           | Proporcional ao saldo de cada obrigação                    |
| D           | Sem sugestão: o usuário informa o valor de cada obrigação  |

**Recomendação técnica:** A (mais antigas primeiro), sempre editável antes de confirmar.
**Precisamos também:** a periodicidade usual de pagamento (semanal, quinzenal, mensal, por escala) e se os
descontos de adiantamento devem ser sugeridos automaticamente no pagamento seguinte.

---

### Outras pendências do Blueprint §19 (não bloqueiam a Fase 2)

- Tratamento legal/contábil de remuneração, adiantamentos, descontos, horas extras e vínculos.
- Dados oficiais da empresa: razão social, CNPJ, endereço, contatos.
- Arquivo oficial do logotipo (vetor ou PNG de alta resolução) — ver `docs/BRAND.md`.

## 3. Dependência das fases

| Fase            | Pode iniciar sem B1–B7?                                                              |
| --------------- | ------------------------------------------------------------------------------------ |
| 2 — Cadastros   | Sim (precisa apenas dos dados oficiais da empresa, que podem ser preenchidos depois) |
| 3 — Operação    | Não: depende de B1, B2, B3, B4, B6                                                   |
| 4 — Remuneração | Não: depende de B2, B4, B5, B6, B7                                                   |
