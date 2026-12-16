# Modelo de dados — ERP ARMOVIG

Schema IndexedDB **versão 1** (Fase 1). Banco: `armovig-erp`. Definição: `src/infra/db/migrations.ts` e
`src/infra/db/records.ts`.

## 1. Convenções (valem para todas as fases)

| Tema            | Regra                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------- |
| Identificadores | UUID v7 (estável, ordenável por criação); registros únicos usam chave fixa (`primary`, `admin`) |
| Relacionamentos | Sempre por ID, nunca por nome                                                                   |
| Datas           | ISO 8601 em UTC com milissegundos; fuso IANA junto quando o horário local importar (Fase 3)     |
| Dinheiro        | Centavos inteiros (Fase 4+) — nunca ponto flutuante                                             |
| Exclusão        | Lógica (`deletedAt`) para dados de negócio; histórico financeiro/operacional nunca é apagado    |
| Serialização    | Somente tipos JSON (garante backup fiel)                                                        |
| Dados sensíveis | Cifrados por campo com AAD tabela/campo/ID; busca por índice cego HMAC (Fase 2+)                |

## 2. Tabelas da Fase 1

### `meta` — chave/valor do sistema · índice: `key`

| key             | value                                                                               | Descrição                        |
| --------------- | ----------------------------------------------------------------------------------- | -------------------------------- |
| `installation`  | `{ installationId, createdAt, createdWithAppVersion }`                              | Identidade da instalação         |
| `settings`      | `{ inactivityLockMinutes (1–120, padrão 10), backupReminderDays (1–90, padrão 7) }` | Configurações                    |
| `loginThrottle` | `{ consecutiveFailures, lockedUntil? }`                                             | Atraso progressivo de tentativas |

### `keyring` — chaveiro (registro único `primary`) · índice: `id`

| Campo                                                    | Tipo                                                           | Descrição                            |
| -------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------ |
| `id`                                                     | `'primary'`                                                    |                                      |
| `formatVersion`                                          | `1`                                                            | Versão do formato do chaveiro        |
| `passwordWrap`                                           | `{ kdf: {PBKDF2, SHA-256, iterations, salt}, blob: {iv, ct} }` | MK cifrada pela senha                |
| `recoveryWrap`                                           | `{ kdf: {HKDF, SHA-256, salt, info}, blob: {iv, ct} }`         | MK cifrada pela chave de recuperação |
| `createdAt`, `passwordChangedAt`, `recoveryKeyCreatedAt` | ISO                                                            | Datas de controle                    |

### `admin` — administrador único (`admin`) · índice: `id`

`{ id: 'admin', displayName, createdAt, updatedAt, lastLoginAt? }`

### `auditLog` — trilha de auditoria (append-only)

Índices: `++seq` (chave), `&id` (único), `at`, `action`, `[entity+entityId]`.

| Campo                   | Descrição                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `seq`                   | Número do registro (chave). Desde a 0.1.1: atribuído explicitamente (último + 1), contínuo, dentro do hash |
| `hashVersion`           | `2` desde a 0.1.1 (hash inclui `seq`); ausente = v1 (0.1.0)                                                |
| `id`                    | UUID v7                                                                                                    |
| `at`                    | Data/hora (UTC)                                                                                            |
| `actor`                 | Nome do administrador, `sistema` ou `não autenticado`                                                      |
| `action`                | Ex.: `auth.login`, `backup.restaurado` (catálogo abaixo)                                                   |
| `entity`, `entityId`    | Entidade e ID afetados                                                                                     |
| `before`, `after`       | Valores anterior/novo (com dados sensíveis mascarados)                                                     |
| `justification`         | Quando aplicável; **sanitizada** antes da gravação (máx. 500 caracteres)                                   |
| `justificationRedacted` | `true` quando a sanitização removeu ou encurtou parte do texto                                             |
| `prevHash`, `hash`      | SHA-256 encadeado (gênese = 64 zeros)                                                                      |

Catálogo de ações da Fase 1: `instalacao.concluida`, `auth.login`, `auth.login.falhou`, `auth.bloqueio.manual`,
`auth.bloqueio.inatividade`, `auth.senha.alterada`, `auth.senha.troca.falhou`, `auth.chave-recuperacao.gerada`,
`auth.chave-recuperacao.geracao.falhou`, `auth.recuperacao.usada`, `auth.recuperacao.falhou`,
`configuracoes.alteradas`, `backup.exportado`, `backup.restaurado`, `schema.migrado`.

### `backupLog` — histórico de backups · índices: `id`, `at`, `kind`

`{ id, at, kind: 'export' | 'restore', fileName, appVersion, schemaVersion, contentSha256, counts }`

### Validação dos registros na restauração (0.1.1)

Cada tabela tem um esquema **estrito** em `src/infra/backup/rowSchemas.ts` (campo desconhecido = recusado):

- `meta` só aceita as chaves `installation`, `settings` e `loginThrottle`; as duas primeiras são obrigatórias.
- O nome do administrador tem no máximo 120 caracteres (também validado na configuração inicial).
- A unicidade da chave primária e dos índices `&` é derivada do próprio schema Dexie.

**Regra para as próximas fases:** toda tabela nova precisa de um esquema em `rowSchemas.ts`. Sem ele, a
restauração recusa o backup (falha fechada), e um teste falha.

## 3. Entidades das próximas fases (proposta — não implementadas)

Mantém-se o modelo proposto na análise inicial (`00_ANALISE_INICIAL.md §4`), a ser detalhado no início de cada
fase e condicionado às respostas B1–B7: Empresa, Cliente, Contrato (+ versões), ContratoPosto, Posto, Cargo,
Funcionário (+ dados de pagamento cifrados, histórico de remuneração, documentos), Alocação, ModeloEscala,
RegraPreço, EscalaProgramada, ExecuçãoEscala, RegistroPonto, Ocorrência, Recebível, Recebimento, Despesa,
ObrigaçãoFuncionário, Pagamento, AlocaçãoPagamento, Adiantamento, Desconto, Anexo.

## 4. Migrações

```ts
interface MigrationStep {
  version: number; // crescente, nunca reutilizada
  description: string; // exibida ao usuário e registrada na auditoria
  stores: Record<string, string | null>; // schema Dexie; null remove a tabela
  transforms?: Record<string, (row) => row | null>; // conversão pura por tabela; null remove o registro
  destructive: boolean; // true ⇒ backup obrigatório antes
}
```

- As mesmas `transforms` rodam no upgrade do IndexedDB e na conversão de backups antigos (`migrateTables`).
- Passos publicados nunca são editados; mudanças geram nova versão.
- Testado com uma cadeia de teste v1→v2 (renomeação de campo, nova tabela, migração destrutiva, backup prévio a
  partir do banco antigo e preservação dos dados): `tests/integration/database.test.ts`,
  `tests/unit/migrations.test.ts`, `tests/integration/backup.test.ts`.
