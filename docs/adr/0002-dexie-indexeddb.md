# ADR 0002 — Dexie sobre IndexedDB

- Status: aceita.
- Contexto: IndexedDB é a persistência aprovada (Blueprint §2). A API nativa é verbosa e propensa a erros de
  transação.

## Decisão

Dexie 4 como camada de acesso, com:

- schema e migrações declarados em `src/infra/db/migrations.ts` (ADR 0006);
- transações explícitas em toda operação composta, incluindo a auditoria;
- proibição (regra de lint) de a UI importar Dexie ou `infra/db`;
- **nenhuma promessa externa aguardada dentro de transação**: criptografia antes da transação; hash da auditoria
  síncrono.

## Alternativas

`idb` (mais fino, mais código próprio para versões/migrações); SQLite-WASM (fora da decisão aprovada, mais pesado).
