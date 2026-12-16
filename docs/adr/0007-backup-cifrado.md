# ADR 0007 — Formato do backup cifrado (B9)

- Status: aceita (B9 aprovado em 16/12/2026). Detalhes em `docs/SECURITY_BACKUP_CRYPTO.md`.

## Decisão

Envelope JSON versionado; cabeçalho em claro (apenas metadados não sensíveis e parâmetros criptográficos)
autenticado como AAD; conteúdo gzip + AES-256-GCM; chave PBKDF2-SHA256 (600.000 it.) a partir de senha própria
do backup, pedida a cada exportação e nunca armazenada; SHA-256 do conteúdo e contagens conferidos na
restauração; restauração atômica, com resumo, backup prévio obrigatório e confirmação digitada.

## Evolução prevista

Com anexos (Fase 2+), migrar para contêiner binário (`formatVersion: 2`) mantendo leitura do formato 1.
