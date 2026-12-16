# Fortalecimento da Fase 1: versão 0.1.1

- **Origem:** revisão estática do commit `2bfacee`. A implementação foi autorizada oficialmente pela Central de
  Comando.
- **Escopo:** somente as cinco correções aprovadas. A Fase 2 continua bloqueada.
- **Decisões:** [ADR 0008](adr/0008-fortalecimento-homologacao.md).
- **Histórico:** o commit `2bfacee` foi preservado. Esta versão é um commit novo por cima dele, sem reescrita
  de histórico e sem alteração na `main`.

## 1. O que foi corrigido

| #   | Achado                                   | Correção                                                                                                                                                                                                                   | Principais arquivos                                                                                                 |
| --- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1   | Truncamento do final da auditoria        | Numeração explícita e contínua; hash v2 com `seq`, compatível com v1; âncora `{seq, hash}` em cada backup, conferida na restauração; "Conferir com um backup" na tela de Auditoria; último registro exibido                | `src/infra/audit/auditLog.ts`, `src/infra/backup/backupService.ts`, `src/modules/settings/ui/AuditPage.tsx`         |
| 2   | PBKDF2 sem máximo                        | Política de 600.000 a 10.000.000; sal, IV, blocos e HKDF validados **antes** de derivar; chaveiro inválido gera `KeyringInvalidError`                                                                                      | `src/infra/crypto/params.ts`, `kdf.ts`, `keyring.ts`, `src/infra/auth/authService.ts`, `src/infra/backup/format.ts` |
| 3   | Sem limites de tamanho nem descompressão | 64 MiB de arquivo, conferido antes da leitura; contador de descompressão (256 MiB, 100:1 após 1 MiB); limites de registros, strings, profundidade e campos; objetos estritos; seleção desabilitada durante o processamento | `src/infra/backup/limits.ts`, `compression.ts`, `backupService.ts`, `src/modules/backup/ui/RestoreWizard.tsx`       |
| 4   | Justificativa sem sanitização            | Sanitização automática e conservadora antes do hash, com o original nunca gravado e `justificationRedacted`; redação estreita em `before`/`after`                                                                          | `src/infra/audit/sanitize.ts`, `mask.ts`, `auditLog.ts`                                                             |
| 5   | Validação incompleta do backup           | Conjunto exato de tabelas; contagens; coerência entre cabeçalho, conteúdo e instalação; esquema estrito por registro com falha fechada; unicidade de chaves                                                                | `src/infra/backup/rowSchemas.ts`, `backupService.ts`, `src/infra/db/migrations.ts`, `src/infra/settings/schema.ts`  |

## 2. Testes executados (`npm run check`)

| Etapa                         | Resultado                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| `tsc -b` (typecheck)          | OK                                                                                        |
| ESLint                        | OK, 0 problemas                                                                           |
| Prettier (`--check`)          | OK                                                                                        |
| Vitest (unidade e integração) | **148/148** em 16 arquivos (eram 61/61). São 87 testes novos ou ampliados para os achados |
| Build de produção (Vite/PWA)  | OK                                                                                        |
| Playwright (Chromium)         | **12/12**: desktop 9, tablet, celular e desktop-responsivo (eram 11)                      |

### Testes de regressão por achado

A matriz completa está em [TEST_PLAN.md](TEST_PLAN.md#matriz-011--achados-da-revisão-de-homologação--testes-de-regressão-adr-0008).

| Achado | Arquivo de teste                                                         | Testes         |
| ------ | ------------------------------------------------------------------------ | -------------- |
| 1      | `tests/integration/hardening-audit.test.ts`, `tests/e2e/backup.spec.ts`  | 13 + 1 E2E     |
| 2      | `tests/integration/hardening-kdf.test.ts`                                | 10             |
| 3      | `tests/integration/hardening-limits.test.ts`, `components.test.tsx`, E2E | 14 + 1 + 1 E2E |
| 4      | `tests/unit/sanitize.test.ts`, `hardening-audit.test.ts` (2)             | 26 + 2         |
| 5      | `tests/integration/hardening-restore.test.ts`                            | 21             |

### Evidências principais

- **Achado 2:**
  - um cabeçalho com 2.000.000.000 de iterações é recusado em menos de 200 ms;
  - um espião no `crypto.subtle` confirma que nenhuma derivação foi chamada;
  - um chaveiro adulterado no IndexedDB é recusado em menos de 1 s, sem derivação e sem contar tentativa.
- **Achado 3:**
  - um `Blob` de 64 MiB + 1 byte é recusado sem que `text()` seja chamado;
  - uma bomba **autêntica** é interrompida pela taxa de compressão. Ela tem cerca de 64 KiB comprimidos que
    expandem para 64 MiB de zeros, selados com a senha correta.
- **Achado 5:**
  - backups fabricados **com a senha correta**, com SHA-256 e contagens coerentes, mas com tabela ausente,
    registro inválido ou chave duplicada, são recusados antes de qualquer gravação.
- **Achado 1:**
  - depois de truncar a trilha e gravar uma entrada nova, a verificação local aprova (limite documentado);
  - a conferência com o backup acusa a divergência.

### Evidências visuais (`docs/evidencias/v0.1.1/`)

- `01-arquivo-acima-do-limite.png`: arquivo de 65 MiB recusado na restauração, com a mensagem de segurança e a
  seleção liberada novamente.
- `02-auditoria-confere-com-backup.png`:
  - "Cadeia íntegra", com o último registro nº X e o hash;
  - o aviso de que a verificação local não detecta a remoção dos últimos registros;
  - o resultado "Trilha confere com o backup".

As evidências da Fase 1 em `docs/evidencias/fase1/` foram regeneradas pela mesma execução. O conteúdo visual é
equivalente; muda apenas a versão 0.1.1 no rodapé.

## 3. Compatibilidade

- **Backups 0.1.0** continuam restauráveis, sem âncora e com a cadeia v1. Há uma exceção: um chaveiro com menos
  de 600.000 iterações é recusado. Isso nunca ocorre com chaveiros gerados pelo app, cujo padrão sempre foi
  600.000.
- **Bancos 0.1.0** continuam funcionando sem migração de schema; a versão de schema continua 1. As entradas v1
  são verificadas com a fórmula original, e as novas entradas v2 continuam a numeração.
- **API interna:**
  - `AppServices.backup.readFile` agora recebe o `Blob`;
  - novo `AppServices.audit.verifyAgainstBackup`;
  - `planRestore` recebe um objeto de opções (`{ migrations, rowSchemas }`).

## 4. Limitações conhecidas

1. **Truncamento do final da auditoria.** A verificação local não detecta a remoção das últimas entradas.
   - A remoção seguida de uma entrada nova também não é detectada localmente. Com a numeração "último + 1" não
     sobra buraco. Isso corrige a expectativa da análise anterior, que previa detectar esse caso pela
     numeração.
   - A detecção depende da **conferência com um backup guardado fora do dispositivo** e cobre só o trecho até a
     âncora desse backup.
   - Quem controla o dispositivo pode reescrever a cadeia inteira.
   - O marcador HMAC não foi implementado, por decisão da Central de Comando.
2. **A sanitização é heurística.** Ela não reconhece:
   - nomes próprios, endereços, placas ou dados escritos por extenso;
   - segredos sem rótulo e com menos de 16 caracteres.

   Por ser conservadora, também remove números legítimos com 6 ou mais dígitos seguidos, como protocolos.

3. **Teto de memória.** O conteúdo descomprimido pode chegar a 256 MiB e é analisado com `JSON.parse` em
   memória, que é o teto aprovado. Em celulares modestos, um backup legítimo perto desse limite pode falhar por
   falta de memória. Os backups reais da Fase 1 têm poucos KB.
4. **Taxa de compressão.** A taxa de 100:1 recusa conteúdos artificiais muito repetitivos. Um backup real, com
   base64 cifrado, UUIDs e hashes, fica muito abaixo desse valor.
5. **Limites revisáveis.** Os limites valem para o formato 1, sem anexos, e precisam ser revistos quando houver
   anexos (Fase 2+).
6. **Tabelas novas.** Toda tabela criada em migração futura precisa de um esquema em `rowSchemas.ts`. Sem ele, a
   restauração recusa o backup, e um teste falha para lembrar.

## 5. Rodada corretiva 0.1.2 (homologação independente da 0.1.1)

Esta rodada foi autorizada pela ordem de serviço 0.1.2, sobre o commit-base `9095c26`. Ela não muda os limites
aprovados nem traz funcionalidade nova. Os detalhes estão no adendo da [ADR 0008](adr/0008-fortalecimento-homologacao.md).

### A. Limite real em bytes no parser

- **Problema:** `parseBackupEnvelope` media `content.length`, que conta unidades UTF-16 e não bytes UTF-8.
- **Correção:**
  - medição em bytes UTF-8 reais (`utf8ByteLength`), sem codificar nem copiar o texto e com parada antecipada;
  - atalhos pelo comprimento: mais unidades que o limite ⇒ recusa; três vezes as unidades dentro do limite ⇒
    aceita, sem contar;
  - `readBackupFile` mantém a conferência de `Blob.size` antes da leitura;
  - `decryptBackup` limita o texto cifrado de envelopes montados fora do parser antes de decodificar.
- **Arquivos:** `src/shared/bytes.ts` e `src/infra/backup/backupService.ts`.

### B. Âncora ausente ou não verificável

- **Problema:** sem âncora e sem registros no backup, a conferência resultava em `consistente`.
- **Correção:**
  - novo estado `nao_verificavel`, com três motivos: `backup_sem_registros`, `ancora_incoerente` e
    `cadeia_do_backup_invalida`;
  - o resultado distingue backup com âncora, backup legado (0.1.0) com registros e backup sem registros, por
    meio de `legacyBackup`, `anchorSource` e `backupAuditEntries`;
  - `status` geral: a cadeia local inválida prevalece (`cadeia_local_invalida`);
  - `consistente`, `truncada` e `divergente` mantêm a semântica quando há evidência válida.
- **Na interface:** quando não é possível verificar, aparece um aviso explicativo, e não um alerta de sucesso.
- **Arquivos:** `src/infra/audit/auditLog.ts`, `src/infra/backup/backupService.ts` e
  `src/modules/settings/ui/AuditPage.tsx`.

### Testes e execução

- **Testes novos:**
  - 15 em `tests/integration/hardening-0.1.2.test.ts`;
  - 3 de interface em `tests/unit/ui/components.test.tsx`.
- **Expectativa atualizada:** uma em `hardening-audit.test.ts`. Ela afirmava `consistente` para âncora `null`,
  que era justamente o defeito. Nenhum teste foi removido.
- **Resultados de cada comando** (logs em `docs/evidencias/v0.1.2/`):

| Comando                  | Resultado                        |
| ------------------------ | -------------------------------- |
| `npm run typecheck`      | OK (saída 0)                     |
| `npm run lint`           | OK (saída 0)                     |
| `npx prettier --check .` | OK (saída 0)                     |
| `npx vitest run`         | 166/166 em 17 arquivos (saída 0) |
| `npm run build`          | OK (saída 0)                     |
| `npm run test:e2e`       | 12/12 (saída 0)                  |
| `npm audit`              | 0 vulnerabilidades (saída 0)     |

### Limitações desta rodada

- Um arquivo com bytes inválidos em UTF-8 é lido com caracteres de substituição (3 bytes cada). Por isso, pode
  passar em `Blob.size` e ser recusado na segunda barreira. Isso é intencional, porque backups válidos são
  ASCII.
- Backups 0.1.0 com registros continuam verificáveis pelo último registro da cadeia contida neles. Essa
  referência só cobre o que o próprio backup registrava, como a âncora explícita.
- Não houve teste ponta a ponta do estado `nao_verificavel`, porque produzir um backup legado ou sem registros
  pela interface exigiria fabricá-lo fora do app. Esse estado é coberto pelos testes de integração e de
  componente.
- As limitações da seção 4 continuam valendo.

## 6. Situação

O trabalho foi interrompido após esta entrega, conforme a autorização. A próxima etapa aguarda nova homologação
da Central de Comando. A Fase 2 continua bloqueada.
