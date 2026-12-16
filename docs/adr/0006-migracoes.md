# ADR 0006 — Migrações de schema e compatibilidade de backups

- Status: aceita.

## Decisão

- Cadeia única de passos versionados (`MigrationStep`), aditivos por padrão.
- Transformações puras por tabela reutilizadas no upgrade do IndexedDB e na conversão de backups antigos.
- Passos `destructive: true` só executam após backup cifrado exportado do banco ainda na versão anterior
  (aberto em modo dinâmico; senha do administrador conferida).
- Banco de versão mais nova que o app: bloqueio sem alteração. Backup mais novo: recusado.
- Toda migração aplicada é registrada na auditoria (`schema.migrado`).

## Consequências

Um único código de migração testado cobre dispositivo e backups; impossível aplicar mudança destrutiva sem
cópia de segurança.
