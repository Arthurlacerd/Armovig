# Criptografia dos backups (B9)

Decisão B9: backup **sempre** criptografado com AES-256-GCM, derivação segura de chave e verificação de
integridade. Este documento descreve o formato e os controles implementados na Fase 1.
Código: `src/infra/backup/` · Testes: `tests/integration/backup.test.ts`, `tests/e2e/backup.spec.ts`.

## 1. Resumo

| Item                    | Implementação                                                                                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cifra                   | AES-256-GCM, IV aleatório de 96 bits por backup, tag de autenticação de 128 bits                                                                                                  |
| Derivação de chave      | PBKDF2-HMAC-SHA256, **600.000 iterações**, sal aleatório de 128 bits por backup                                                                                                   |
| Senha do backup         | Pedida a cada exportação, mínimo de 10 caracteres, **nunca armazenada**                                                                                                           |
| Metadados autenticados  | Cabeçalho inteiro usado como AAD do GCM: alterar qualquer campo impede a abertura                                                                                                 |
| Integridade do conteúdo | Tag GCM + SHA-256 do conteúdo canônico + contagem de registros por tabela + validação de esquema (Zod)                                                                            |
| Compressão              | gzip antes de cifrar (Compression Streams API)                                                                                                                                    |
| Cobertura               | **Todas** as tabelas do banco (configurações, chaveiro, administrador, auditoria, histórico de backups)                                                                           |
| Bibliotecas             | Somente WebCrypto nativa do navegador; nenhuma criptografia implementada à mão (o SHA-256 síncrono da auditoria é usado só para encadear hashes — ver `SECURITY_DATA_AT_REST.md`) |

## 2. Formato do arquivo (`.armovig-backup`, formato versão 1)

Arquivo JSON em texto:

```json
{
  "format": "armovig-backup",
  "formatVersion": 1,
  "header": {
    "createdAt": "2026-12-16T14:41:21.442Z",
    "appVersion": "0.1.0",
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
  "tables": { "admin": [ … ], "auditLog": [ … ], … }
}
```

`contentSha256` = SHA-256 do JSON canônico de `tables`.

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

1. **Formato**: JSON válido, `format = armovig-backup`, `formatVersion` suportada, cabeçalho validado (Zod).
2. **Senha**: deriva a chave com os parâmetros do cabeçalho e decifra. Falha do GCM ⇒ "senha incorreta ou
   arquivo alterado/corrompido" (não é possível distinguir — por desenho, nada é revelado).
3. **Integridade**: descompressão, esquema do payload, `contentSha256`, contagens por tabela e coerência do
   schema entre cabeçalho e conteúdo.
4. **Compatibilidade**: schema mais novo que o app ⇒ recusado; schema anterior ⇒ convertido pelas **mesmas**
   migrações do banco (`src/infra/db/migrations.ts`); tabelas desconhecidas ⇒ recusado.
5. **Registros essenciais**: exatamente um chaveiro e um administrador válidos; entradas de auditoria válidas.
6. **Cadeia de auditoria do backup** verificada; divergência é exibida e registrada (não bloqueia, pois pode ser a
   única cópia existente).
7. **Resumo**: o que existe hoje × o que será restaurado, por tabela.
8. **Proteção do estado atual**: se o dispositivo já tem dados, é obrigatório exportar um backup do estado atual
   antes de prosseguir.
9. **Confirmação**: digitar `RESTAURAR`.
10. **Aplicação atômica**: limpa e regrava todas as tabelas numa única transação; registra `backup.restaurado`
    na auditoria e no histórico. A sessão é encerrada: entra-se com a senha (ou chave de recuperação) vigente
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

## 7. Limites e responsabilidades do usuário

- **Senha do backup perdida = backup irrecuperável.** Não há "porta dos fundos". Recomenda-se guardar a senha
  junto à chave de recuperação, em local físico seguro.
- O backup só protege se for guardado **fora do dispositivo** (pendrive, outro computador, nuvem pessoal).
- PBKDF2 é a melhor KDF disponível nativamente na WebCrypto; Argon2id seria mais resistente a GPUs, mas
  exigiria biblioteca WebAssembly de terceiros (ver ADR 0004). Os parâmetros ficam no cabeçalho, permitindo
  aumentar o custo ou trocar a KDF numa versão futura sem perder a leitura de backups antigos.
- Na Fase 1 o formato é JSON com base64 (~33% maior que binário). Quando houver anexos (Fase 2+), o formato
  evoluirá para contêiner binário; o campo `formatVersion` prevê essa transição.
