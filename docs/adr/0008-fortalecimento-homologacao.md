# ADR 0008 — Fortalecimento da Fase 1 após a revisão de homologação (versão 0.1.1)

- Status: aceita (autorização oficial da Central de Comando, 16/12/2026).
- Origem: revisão estática do commit `2bfacee` (cinco achados).
- Escopo: exclusivamente a Fase 1. Nenhuma funcionalidade nova de negócio.
- Complementa: ADR 0004 (KDF), ADR 0006 (migrações), ADR 0007 (backup cifrado).

## Contexto

O app não tem servidor. Há dois vetores de ataque:

- **(a) Arquivo malicioso:** alguém entrega um arquivo de backup fabricado, às vezes junto com a senha dele.
- **(b) Acesso ao dispositivo:** quem controla o dispositivo pode editar o IndexedDB diretamente.

A revisão apontou cinco pontos:

| #   | Achado                                                  | Classificação                                         |
| --- | ------------------------------------------------------- | ----------------------------------------------------- |
| 1   | Apagar o final da cadeia de auditoria não é detectado   | Limitação de projeto; melhoria preventiva parcial     |
| 2   | Não há limite máximo de iterações PBKDF2 na importação  | Vulnerabilidade baixa (DoS local, vetor a, sem senha) |
| 3   | Restauração sem limites de tamanho nem de descompressão | Vulnerabilidade baixa (DoS local, vetor a)            |
| 4   | Justificativa da auditoria gravada sem sanitização      | Melhoria preventiva                                   |
| 5   | Backup sem validação integral de tabelas e registros    | Melhoria preventiva                                   |

## Decisões

### 1. Auditoria: numeração explícita, hash v2, âncora e conferência externa

- `appendAudit` grava `seq = último + 1` em vez de usar o contador automático do IndexedDB. O contador nunca
  volta atrás, e por isso criaria buracos falsos depois de uma restauração.
- **Hash v2** (`hashVersion: 2`): inclui `v`, `seq` e `justificationRedacted`, além dos campos da v1. Entradas
  sem `hashVersion` (0.1.0) continuam verificadas com a fórmula v1.
- **A verificação passa a exigir:**
  - numeração estritamente crescente;
  - numeração contínua a partir das entradas v2. Saltos entre entradas v1 são tolerados, porque a 0.1.0 os
    gerava legitimamente após restaurações;
  - nenhuma entrada v1 depois de uma v2, ou seja, sem rebaixamento de versão.
- A verificação devolve o último registro, `head {seq, hash}`, que a tela mostra para o administrador anotar.
- **Âncora no backup:** o conteúdo do backup leva `auditAnchor {seq, hash} | null`, o último registro no momento
  da exportação. Na restauração, a cadeia contida no backup precisa terminar exatamente na âncora; se não
  terminar, a restauração é recusada. Backups 0.1.0, sem âncora, continuam aceitos.
- **Conferência externa:** a opção "Conferir com um backup", na tela de Auditoria, exige que a trilha local
  contenha o registro `âncora.seq` com o mesmo hash. Como cada hash depende de todos os anteriores, isso
  confirma também todo o trecho até a âncora. Os resultados possíveis são:
  - `consistente`;
  - `truncada`: o registro não existe mais;
  - `divergente`: o registro existe, mas com outro hash;
  - `nao_verificavel` (desde a 0.1.2, ver adendo abaixo): o backup não oferece referência válida.
- **Fora desta rodada,** por decisão da Central de Comando: o marcador de último registro autenticado por HMAC.

### 2. KDF: política de produção de 600.000 a 10.000.000 iterações, validada antes de derivar

- `src/infra/crypto/params.ts` concentra a política e as validações:
  - PBKDF2: nome, hash, iterações inteiras dentro da política e sal de exatamente 16 bytes;
  - HKDF: nome, hash, sal de 16 bytes e `info` igual à constante;
  - blocos AES-GCM: IV de 12 bytes e texto cifrado de no mínimo 16 bytes. No chaveiro, o texto cifrado tem
    exatamente 48 bytes.
- `deriveKeyFromPassword` valida antes de chamar o WebCrypto, em qualquer caminho.
- `assertKeyringMaterial` valida o chaveiro inteiro antes do login, da troca de senha, da recuperação, da nova
  chave de recuperação e da restauração.
- Um chaveiro inválido no IndexedDB gera `KeyringInvalidError`: o login responde de imediato, sem derivar, e
  sem contar como tentativa incorreta.
- O cabeçalho do backup passa a ser estrito: campo desconhecido recusa o arquivo. Também valida limites de
  iterações, tamanhos exatos de sal e IV, `appVersion` no padrão `^[0-9A-Za-z.+-]{1,32}$` e `installationId`
  no formato UUID ou `null`.
- O app não gera backup fora da política.
- **Testes:** só os testes de autenticação usam 1.000 iterações, por meio de uma política explícita de teste.
  Todos os backups de teste usam a política de produção.

### 3. Limites de importação (`src/infra/backup/limits.ts`)

| Limite                   | Valor                     | Onde é aplicado                                                                                  |
| ------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------ |
| Tamanho do arquivo       | 64 MiB                    | `readBackupFile` confere `file.size` **antes** de ler; o parser confere o texto de novo          |
| Texto cifrado            | > 16 bytes e ≤ 64 MiB     | Forma do base64 e tamanho calculados sem decodificar; tamanho conferido de novo após decodificar |
| Conteúdo descomprimido   | 256 MiB                   | `gunzip` com contador: lê em blocos e interrompe ao ultrapassar                                  |
| Taxa de compressão       | 100:1, após 1 MiB         | Mesmo contador; a tolerância de 1 MiB evita falsos positivos em backups pequenos                 |
| Registros no total       | 2.000.000                 | Antes da validação de esquema                                                                    |
| Maior string do conteúdo | 1 MiB                     | Varredura iterativa, sem recursão                                                                |
| Profundidade do JSON     | 32 níveis                 | Idem; também no envelope                                                                         |
| Nome de campo            | 256 caracteres            | Idem                                                                                             |
| Campos do cabeçalho      | Tamanhos fixos ou máximos | Esquemas Zod estritos                                                                            |

- A interface desabilita a seleção de arquivo enquanto o anterior é processado e só lê arquivos pelo serviço.
- Os limites valem para o formato 1, sem anexos. Precisam ser revistos quando houver anexos (Fase 2+, ADR 0007).

### 4. Sanitização automática e conservadora das justificativas (`src/infra/audit/sanitize.ts`)

- **Antes do hash e da gravação,** a justificativa passa por estas etapas:
  1. normalização NFC;
  2. remoção de controles C0/C1, caracteres de largura zero e marcas bidirecionais;
  3. junção de espaços;
  4. remoção, com o marcador `[dado removido]`, de:
     - valores após rótulos de segredo (`senha:`, `password=`, `token:`, `chave de recuperação:`…), até `;`
       ou o fim do texto;
     - e-mails, chaves de recuperação, UUIDs, cartões, CNPJ, CPF e telefones;
     - tokens alfanuméricos de 16 ou mais caracteres;
     - sequências de 6 ou mais dígitos;
  5. limite de 500 caracteres.
- Quando algo é removido ou encurtado, a entrada recebe `justificationRedacted: true`, que também entra no
  hash v2. **O texto original nunca é gravado.**
- **Textos em `before`/`after`** passam por uma redação mais estreita, para não destruir dados legítimos como
  nomes de arquivo, hashes e versões. Ela remove "senha: …", e-mail, chave de recuperação, CNPJ e CPF. Isso se
  soma ao mascaramento por nome de campo, que já existia.
- Datas (`16/12/2026`), horários e valores (`R$ 1.500,00`) são preservados.

### 5. Validação integral do backup

- **Conjunto exato de tabelas** da versão do backup: tabela ausente ou desconhecida faz a restauração ser
  recusada.
- **Contagens:**
  - as chaves de `counts` são exatamente as tabelas do conteúdo;
  - cada valor confere com o número de registros da tabela.
- **Coerência entre cabeçalho e conteúdo:** `createdAt` igual a `exportedAt`, `appVersion`, `schemaVersion` e
  `installationId`.
- **Coerência com os metadados:** `installationId` deve ser igual ao de `meta.installation`.
- **Cada registro,** já convertido pelas migrações, é validado contra o esquema **estrito** da versão atual
  (`src/infra/backup/rowSchemas.ts`):
  - `meta`: união discriminada por chave; `installation` e `settings` são obrigatórios;
  - `keyring`: estrutura mais `assertKeyringMaterial`;
  - `admin`;
  - `auditLog`: completo, com os campos v2;
  - `backupLog`.
- **Falha fechada:** tabela sem esquema faz a restauração ser recusada, e um teste garante que toda tabela do
  schema atual tenha esquema.
- **Unicidade:** chave primária e índices `&` são derivados do próprio schema Dexie (`uniqueKeyPaths`) e
  conferidos antes de tocar o banco.
- **Estado de login:** o estado de tentativas de login (`loginThrottle`) do backup não é restaurado; ele
  recomeça do zero, para que um bloqueio gravado no backup não impeça o acesso.

## Adendo 0.1.2 — correções da homologação independente da 0.1.1

Autorizado pela ordem de serviço 0.1.2. Os limites aprovados acima **não mudaram**.

### A. Limite em bytes UTF-8 reais no parser

- `parseBackupEnvelope` media `content.length`, que conta unidades UTF-16, não bytes. Um texto com caracteres
  de 2, 3 ou 4 bytes podia passar com mais de 64 MiB reais.
- Agora o tamanho é medido em **bytes UTF-8 reais**, sem codificar o texto (sem cópia em memória). A medição
  usa dois atalhos seguros pelo comprimento, porque cada unidade UTF-16 ocupa de 1 a 3 bytes:
  - mais unidades que o limite ⇒ recusa;
  - três vezes o número de unidades dentro do limite ⇒ aceita.
- Só na faixa intermediária os bytes são contados, e a contagem para assim que o limite é ultrapassado
  (`utf8ByteLength`, que reproduz o `TextEncoder`).
- `readBackupFile` continua conferindo `Blob.size` antes de ler.
- `decryptBackup` passou a limitar o texto cifrado de um envelope montado fora do parser, **antes** de
  decodificá-lo. Assim, todos os caminhos públicos (`readBackupFile`, `parseBackupEnvelope`, `decryptBackup` e
  `compareAuditWithBackup`) ficam protegidos.

### B. Estado explícito `nao_verificavel` na conferência da trilha

**Princípio:** ausência de evidência **não** é integridade confirmada.

- **`compareWithAnchor(…, null)`** devolve `nao_verificavel` (antes: `consistente`).
- **`compareAuditWithBackup`** classifica o backup antes de comparar:

| Backup                                                                | Referência usada                                                                   | Resultado                                       |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------- |
| Com âncora (0.1.1+), cadeia do backup válida e terminando nela        | A âncora (`anchorSource: ancora_do_backup`)                                        | `consistente`, `truncada` ou `divergente`       |
| Legado 0.1.0, sem âncora, com registros e cadeia válida               | O último registro da cadeia contida no backup (`ultimo_registro_do_backup_legado`) | `consistente`, `truncada` ou `divergente`       |
| Sem registros de auditoria (âncora `null` ou legado vazio)            | Nenhuma                                                                            | `nao_verificavel` (`backup_sem_registros`)      |
| Âncora que não é o último registro do backup, ou âncora sem registros | Nenhuma                                                                            | `nao_verificavel` (`ancora_incoerente`)         |
| Cadeia contida no backup inválida                                     | Nenhuma                                                                            | `nao_verificavel` (`cadeia_do_backup_invalida`) |

- **Resultado geral (`status`):** se a cadeia **local** não se verifica, prevalece `cadeia_local_invalida`,
  mesmo que os hashes armazenados batam com a âncora.
- **Inalterados:** `consistente`, `truncada` e `divergente` mantêm a semântica quando há evidência válida.
- **O resultado traz também:**
  - `legacyBackup`: se o backup é anterior à 0.1.1;
  - `anchorSource`: de onde veio a referência;
  - `backupAuditEntries`: quantos registros de auditoria o backup contém.
- **Na interface:**
  - só `consistente` mostra alerta de sucesso;
  - `nao_verificavel` mostra o aviso "Não foi possível verificar a trilha com este backup", com o motivo e a
    observação de que o resultado não confirma nem nega a integridade;
  - `truncada`, `divergente` e `cadeia_local_invalida` mostram alerta de perigo.

## Consequências

- Backups 0.1.0 continuam restauráveis, com a cadeia v1 e sem âncora.
- **Um backup de 0.1.0 pode ser recusado** se o chaveiro tiver menos de 600.000 iterações. O padrão sempre foi
  600.000, então isso só acontece com chaveiros fabricados.
- Auditorias 0.1.0 continuam verificáveis e passam a receber entradas v2 em sequência.
- **Ao criar uma tabela em migração futura,** é obrigatório acrescentar o esquema dela em `rowSchemas.ts`.

## Limitações conhecidas (registradas também em `SECURITY_DATA_AT_REST.md` §6)

- **Truncamento do final da auditoria:**
  - a verificação local não detecta a remoção das últimas entradas, nem a remoção seguida de uma entrada nova;
    com a numeração "último + 1" não sobra buraco;
  - isso só é detectado na conferência contra um backup guardado fora do dispositivo, e só até a âncora dele;
  - quem controla o dispositivo pode reescrever a cadeia inteira.
- A sanitização é heurística: nomes próprios, endereços e dados descritos por extenso não são reconhecidos.
- O conteúdo descomprimido pode chegar a 256 MiB e é analisado em memória pelo `JSON.parse`. Esse é o teto
  aprovado.
