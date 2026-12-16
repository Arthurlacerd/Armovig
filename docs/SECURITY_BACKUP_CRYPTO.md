# Criptografia dos backups (B9)

Decisão B9: backup **sempre** criptografado com AES-256-GCM, derivação segura de chave e verificação de
integridade. Este documento descreve o formato e os controles implementados na Fase 1, com o fortalecimento
da versão 0.1.1 (ADR 0008).
Código: `src/infra/backup/`, `src/infra/crypto/params.ts` · Testes: `tests/integration/backup.test.ts`,
`tests/integration/hardening-*.test.ts`, `tests/e2e/backup.spec.ts`.

## 1. Resumo

| Item                    | Implementação                                                                                                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cifra                   | AES-256-GCM, IV aleatório de 96 bits por backup, tag de autenticação de 128 bits                                                                                                   |
| Derivação de chave      | PBKDF2-HMAC-SHA256, **600.000 iterações**, sal aleatório de 128 bits por backup; na importação, aceitas apenas **600.000 a 10.000.000** (validado antes de derivar)                |
| Senha do backup         | Pedida a cada exportação, mínimo de 10 caracteres, **nunca armazenada**                                                                                                            |
| Metadados autenticados  | Cabeçalho inteiro usado como AAD do GCM: alterar qualquer campo impede a abertura                                                                                                  |
| Integridade do conteúdo | Tag GCM + SHA-256 do conteúdo canônico + contagens + validação integral (tabelas, registros estritos, unicidade, coerência cabeçalho × conteúdo × metadados) + âncora da auditoria |
| Limites de importação   | Arquivo 64 MiB, descomprimido 256 MiB, taxa 100:1 após 1 MiB, 2.000.000 registros, strings de 1 MiB, profundidade 32 (§4.1)                                                        |
| Compressão              | gzip antes de cifrar (Compression Streams API)                                                                                                                                     |
| Cobertura               | **Todas** as tabelas do banco (configurações, chaveiro, administrador, auditoria, histórico de backups)                                                                            |
| Bibliotecas             | Somente WebCrypto nativa do navegador; nenhuma criptografia implementada à mão (o SHA-256 síncrono da auditoria é usado só para encadear hashes — ver `SECURITY_DATA_AT_REST.md`)  |

## 2. Formato do arquivo (`.armovig-backup`, formato versão 1)

Arquivo JSON em texto:

```json
{
  "format": "armovig-backup",
  "formatVersion": 1,
  "header": {
    "createdAt": "2026-12-16T14:41:21.442Z",
    "appVersion": "0.1.1",
    "schemaVersion": 1,
    "installationId": "01a27f4c-…",
    "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<base64>" },
    "cipher": { "name": "AES-GCM", "keyLength": 256, "tagLength": 128, "iv": "<base64>" },
    "compression": "gzip"
  },
  "ciphertext": "<base64 de AES-256-GCM(gzip(JSON do payload))>"
}
```

- **Em claro** ficam apenas: data de criação, versão do app, versão do schema, identificador da instalação e os
  parâmetros criptográficos. Nenhum dado de negócio, nome ou configuração.
- **AAD** = JSON canônico (chaves ordenadas) de `{ format, formatVersion, header }`.

Payload (após decifrar e descomprimir):

```json
{
  "schemaVersion": 1,
  "exportedAt": "…",
  "appVersion": "…",
  "installationId": "…",
  "counts": { "admin": 1, "auditLog": 12, "backupLog": 0, "keyring": 1, "meta": 3 },
  "contentSha256": "<hex>",
  "tables": { "admin": [ … ], "auditLog": [ … ], … },
  "auditAnchor": { "seq": 12, "hash": "<hex>" }
}
```

`contentSha256` = SHA-256 do JSON canônico de `tables`. `auditAnchor` (desde a 0.1.1) é o último registro da
auditoria no momento da exportação (`null` se a trilha estiver vazia); backups 0.1.0 não têm o campo.

Desde a 0.1.1, envelope, cabeçalho e payload são **estritos**: qualquer campo desconhecido recusa o arquivo.
Restrições do cabeçalho: `iterations` inteiro de 600.000 a 10.000.000; `salt` com exatamente 16 bytes; `iv` com
exatamente 12 bytes; `appVersion` no padrão `^[0-9A-Za-z.+-]{1,32}$`; `installationId` UUID ou `null`.

## 3. Exportação

1. Lê todas as tabelas numa **única transação de leitura** (fotografia consistente).
2. Calcula contagens e `contentSha256`.
3. Gera sal (16 bytes) e IV (12 bytes) com `crypto.getRandomValues`.
4. Deriva a chave com PBKDF2-SHA256 (600.000 iterações) — chave não exportável, uso restrito a `encrypt`.
5. Comprime (gzip) e cifra com AES-256-GCM usando o cabeçalho como AAD.
6. Baixa o arquivo `armovig-backup-AAAAMMDD-HHMMSS.armovig-backup`.
7. Registra no histórico de backups e na auditoria (`backup.exportado`, com o SHA-256 do conteúdo).

> O registro da exportação é gravado **depois** da fotografia; por isso o próprio backup não contém a entrada
> `backup.exportado` que o descreve. Isso é esperado.

## 4. Restauração

1. **Tamanho**: `file.size` ≤ 64 MiB conferido **antes** de ler o arquivo (`readBackupFile`); o parser confere
   de novo o texto lido, em **bytes UTF-8 reais** (0.1.2), sem copiá-lo.
2. **Formato**: JSON válido, `format = armovig-backup`, `formatVersion` suportada, limites de estrutura,
   cabeçalho estrito (Zod), forma e tamanho do texto cifrado.
3. **Parâmetros**: política PBKDF2, sal, IV e texto cifrado validados de novo **antes** de qualquer derivação.
4. **Senha**: deriva a chave com os parâmetros do cabeçalho e decifra. Falha do GCM ⇒ "senha incorreta ou
   arquivo alterado/corrompido" (não é possível distinguir — por desenho, nada é revelado).
5. **Descompressão com contador**: interrompe acima de 256 MiB ou de 100:1 (após 1 MiB).
6. **Integridade**: limites do JSON, total de registros, esquema estrito do payload, `contentSha256`, contagens
   (mesmas tabelas e mesmos números) e coerência entre cabeçalho e conteúdo (`createdAt`/`exportedAt`,
   `appVersion`, `schemaVersion`, `installationId`).
7. **Compatibilidade**: schema mais novo que o app ⇒ recusado; schema anterior ⇒ convertido pelas **mesmas**
   migrações do banco (`src/infra/db/migrations.ts`); tabela desconhecida **ou ausente** ⇒ recusado.
8. **Validação integral**: cada registro, já convertido, contra o esquema estrito da versão atual
   (`src/infra/backup/rowSchemas.ts`, falha fechada); unicidade da chave primária e dos índices únicos;
   `meta.installation` e `meta.settings` obrigatórios e `installationId` coerente; exatamente um chaveiro
   (parâmetros validados como no login) e um administrador.
9. **Cadeia de auditoria do backup** verificada; se houver âncora, a cadeia precisa terminar nela (senão o
   backup é recusado). Divergência interna da cadeia é exibida e registrada (não bloqueia, pois pode ser a
   única cópia existente).
10. **Resumo**: o que existe hoje × o que será restaurado, por tabela.
11. **Proteção do estado atual**: se o dispositivo já tem dados, é obrigatório exportar um backup do estado atual
    antes de prosseguir.
12. **Confirmação**: digitar `RESTAURAR`.
13. **Aplicação atômica**: limpa e regrava todas as tabelas numa única transação (o estado de tentativas de
    login do backup não é restaurado: recomeça do zero); registra `backup.restaurado` na auditoria e no
    histórico. A sessão é encerrada: entra-se com a senha (ou chave de recuperação) vigente
    no backup.

## 5. Relação com a senha e a chave de recuperação do sistema

O backup contém o chaveiro (a chave mestra **protegida** pela senha do administrador e pela chave de
recuperação — nunca em claro). Portanto:

- para **abrir o arquivo** é preciso a **senha do backup**;
- para **entrar no sistema** depois de restaurar é preciso a **senha do administrador** ou a **chave de
  recuperação** vigentes na data do backup.

Duas barreiras independentes. Quem obtém o arquivo e a senha do backup ainda não acessa os campos cifrados sem
a senha do administrador ou a chave de recuperação.

## 6. Ameaças consideradas

| Ameaça                                                            | Controle                                                                   |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Arquivo copiado por terceiro                                      | Conteúdo cifrado; força bruta custa 600.000 iterações PBKDF2 por tentativa |
| Alteração do cabeçalho (ex.: trocar versão para forçar conversão) | Cabeçalho é AAD: decifragem falha                                          |
| Alteração/corrupção do conteúdo                                   | Tag GCM; SHA-256 e contagens conferidos após decifrar                      |
| Backup de versão futura restaurado em app antigo                  | Recusado com mensagem clara                                                |
| Restauração acidental                                             | Resumo, backup obrigatório do estado atual, confirmação digitada           |
| Falha no meio da restauração                                      | Transação única: nada muda se algo falhar                                  |
| Iterações PBKDF2 absurdas no cabeçalho (trava sem pedir senha)    | Política 600.000–10.000.000 validada antes de derivar (0.1.1)              |
| Arquivo gigante                                                   | Tamanho conferido antes da leitura: 64 MiB (0.1.1)                         |
| Bomba de descompressão (com a senha do atacante)                  | Contador: 256 MiB e 100:1 após 1 MiB (0.1.1)                               |
| Conteúdo fabricado com a senha do atacante                        | Validação integral de tabelas, registros, unicidade e metadados (0.1.1)    |
| Chaveiro fabricado (iterações fracas ou excessivas)               | Mesmas regras do login: recusado na restauração (0.1.1)                    |
| Truncamento do final da auditoria                                 | Âncora no backup + "Conferir com um backup" (0.1.1; ver limites)           |

## 7. Limites e responsabilidades do usuário

- **Senha do backup perdida = backup irrecuperável.** Não há "porta dos fundos". Recomenda-se guardar a senha
  junto à chave de recuperação, em local físico seguro.
- O backup só protege se for guardado **fora do dispositivo** (pendrive, outro computador, nuvem pessoal).
- PBKDF2 é a melhor KDF disponível nativamente na WebCrypto; Argon2id seria mais resistente a GPUs, mas
  exigiria biblioteca WebAssembly de terceiros (ver ADR 0004). Os parâmetros ficam no cabeçalho, permitindo
  aumentar o custo ou trocar a KDF numa versão futura sem perder a leitura de backups antigos.
- Na Fase 1 o formato é JSON com base64 (~33% maior que binário). Quando houver anexos (Fase 2+), o formato
  evoluirá para contêiner binário; o campo `formatVersion` prevê essa transição. Os limites de importação
  (§4.1) valem para o formato 1 e serão revistos nessa transição.
- A taxa máxima de 100:1 é folgada para backups reais (que contêm base64 cifrado, UUIDs e hashes, pouco
  compressíveis); conteúdos artificiais muito repetitivos são recusados por desenho.

## 4.1 Limites de importação (0.1.1, ADR 0008)

| Limite               | Valor            | Constante (`src/infra/backup/limits.ts`) |
| -------------------- | ---------------- | ---------------------------------------- |
| Arquivo              | 64 MiB           | `maxFileBytes`                           |
| Descomprimido        | 256 MiB          | `maxDecompressedBytes`                   |
| Taxa de compressão   | 100:1 após 1 MiB | `maxCompressionRatio`, `ratioGraceBytes` |
| Registros no total   | 2.000.000        | `maxTotalRows`                           |
| Maior string         | 1 MiB            | `maxStringLength`                        |
| Profundidade do JSON | 32               | `maxJsonDepth`                           |
| Nome de campo        | 256 caracteres   | `maxKeyLength`                           |

Arquivo recusado por limite gera a mensagem "Backup recusado por segurança: …" (`BackupLimitError`).

**Medição do tamanho (0.1.2).** O limite de 64 MiB vale em bytes nos três pontos de importação:

- `Blob.size`, antes da leitura;
- bytes UTF-8 do texto em `parseBackupEnvelope`, não `content.length`, que conta unidades UTF-16;
- bytes UTF-8 do texto cifrado em `decryptBackup`, antes de decodificar, para envelopes montados fora do parser.

A contagem não copia o texto e para assim que o limite é ultrapassado.

Um arquivo com bytes inválidos em UTF-8 é lido com substituição (U+FFFD, 3 bytes). Por isso, pode passar em
`Blob.size` e ser recusado na segunda barreira. Isso é intencional: um backup válido é texto ASCII.
