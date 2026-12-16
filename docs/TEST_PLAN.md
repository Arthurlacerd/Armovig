# Plano de testes — ERP ARMOVIG

## Como executar

```bash
npm ci
npm run typecheck      # TypeScript strict
npm run lint           # ESLint (inclui regra: UI não acessa o banco)
npm test               # Vitest: unidade + integração (IndexedDB via fake-indexeddb)
npm run test:coverage  # idem, com cobertura
npm run build          # build de produção + service worker
npm run test:e2e       # Playwright sobre o build (vite preview)
npm run check          # tudo acima em sequência
```

Para usar um Chromium já instalado: `PW_CHROMIUM_PATH=/caminho/do/chrome npm run test:e2e`.
Sem a variável, o Playwright usa o próprio navegador (`npx playwright install chromium`).

Observação: nos testes de unidade/integração o PBKDF2 usa iterações reduzidas para velocidade; o formato de
backup exige ≥ 100.000. Os testes E2E usam os parâmetros reais de produção (600.000).

## Níveis

| Nível         | Ferramenta                                  | Onde                | Foco                                                                                                                                                                                                                                                                   |
| ------------- | ------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unidade       | Vitest                                      | `tests/unit`        | SHA-256 (vetores FIPS + comparação com nativo), base64, JSON canônico, UUID v7, chave de recuperação, política de senha, atraso progressivo, máscara de auditoria, cadeia de migrações, componentes (chave de recuperação, bloqueio por inatividade)                   |
| Integração    | Vitest + fake-indexeddb + WebCrypto do Node | `tests/integration` | Chaveiro, cifragem de campos e índice cego, autenticação/recuperação/troca de senha, auditoria encadeada e atômica, backup (ida e volta, adulteração, senha errada, versões), migrações reais no IndexedDB, configurações, regressões da 0.1.1 (`hardening-*.test.ts`) |
| Ponta a ponta | Playwright (Chromium)                       | `tests/e2e`         | Fluxos reais no build de produção, offline, responsividade, uma aba ativa                                                                                                                                                                                              |

## Matriz Fase 1 — requisito × evidência

| Requisito (Blueprint / decisão)                                                                    | Teste                                                                                |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Autenticação local, senha nunca em claro (§15)                                                     | `auth.test.ts` "grava chaveiro…", `auth.spec.ts`                                     |
| Recuperação sem servidor preservando dados (B8)                                                    | `auth.test.ts` "recupera com a chave…", `recovery.spec.ts`                           |
| Bloqueio por inatividade configurável (§15)                                                        | `components.test.tsx`, `auth.spec.ts` "bloqueio por inatividade"                     |
| Proteção contra tentativas repetidas                                                               | `auth.test.ts` "bloqueia temporariamente…", `policies.test.ts`                       |
| Auditoria de operações críticas com usuário, data, entidade, ID, antes/depois, justificativa (§15) | `audit.test.ts`, `database.test.ts` (configurações), `recovery.spec.ts`              |
| Auditoria na mesma transação                                                                       | `audit.test.ts` "a auditoria é gravada na MESMA transação…"                          |
| Integridade da auditoria verificável                                                               | `audit.test.ts` (alteração/remoção detectadas), `recovery.spec.ts`, `backup.spec.ts` |
| Backup cifrado AES-256-GCM + KDF + integridade (B9)                                                | `backup.test.ts`, `backup.spec.ts`                                                   |
| Validar estrutura e integridade antes de importar (§16)                                            | `backup.test.ts` (formato, AAD, conteúdo, senha, chaveiro ausente)                   |
| Mostrar o que será substituído e exigir confirmação (§16)                                          | `backup.spec.ts` (resumo, RESTAURAR, backup prévio obrigatório)                      |
| Restauração registrada na auditoria (§16)                                                          | `backup.test.ts`, `backup.spec.ts`                                                   |
| Restauração em perfil limpo (§16)                                                                  | `backup.spec.ts` "…perfil limpo"                                                     |
| Compatibilidade entre versões (§16)                                                                | `backup.test.ts` (schema antigo convertido, mais novo recusado), `database.test.ts`  |
| Migrações versionadas e testadas; backup antes de destrutivas (§14)                                | `migrations.test.ts`, `database.test.ts`                                             |
| Offline: abrir, autenticar, consultar e gravar sem internet (§17)                                  | `offline.spec.ts`                                                                    |
| Nenhuma dependência de rede externa                                                                | `offline.spec.ts` (todas as requisições locais)                                      |
| Responsividade celular/tablet/desktop (§17)                                                        | `responsive.spec.ts` (3 projetos, sem rolagem horizontal)                            |
| Integridade com várias abas                                                                        | `auth.spec.ts` "uma única aba ativa por vez"                                         |
| Identidade visual (§3)                                                                             | Evidências em `docs/evidencias/fase1/`                                               |

## Matriz 0.1.1 — achados da revisão de homologação × testes de regressão (ADR 0008)

| Achado                                         | Testes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Truncamento do final da auditoria           | `hardening-audit.test.ts`: seq contínuo e hash v2; renumeração; buraco v2; rebaixamento; cadeia mista v1+v2; **limite documentado** (truncar, e truncar + gravar, passam localmente); âncora no backup; conferência externa (consistente/truncada/divergente); âncora divergente recusada; backup 0.1.0 sem âncora; restauração de backup antigo sem falso positivo. `backup.spec.ts` (conferência na interface)                                                                                                                                          |
| 2. Iterações PBKDF2 sem máximo                 | `hardening-kdf.test.ts`: derivação recusa fora da política sem chamar o WebCrypto (espião); cabeçalho com 2 bilhões recusado em < 200 ms; revalidação em `decryptBackup`; mínimo, sal, IV, hash e campos extras; limites exatos 600.000 e 10.000.000 aceitos; app não gera backup fora da política; chaveiro inválido (8 variações); chaveiro adulterado no IndexedDB ⇒ `KeyringInvalidError` imediato e sem contar tentativa; chaveiro fora da política no backup recusado                                                                               |
| 3. Limites de tamanho e bomba de descompressão | `hardening-limits.test.ts`: arquivo > 64 MiB recusado **sem leitura** (espião em `text()`); 2ª barreira no parser; ciphertext malformado/curto; JSON profundo no envelope; **bomba autêntica** (64 MiB de zeros selados com a senha) interrompida; limite absoluto do contador; conteúdo legítimo dentro da tolerância e pouco comprimível aceito; > 2.000.000 registros; string > 1 MiB; profundidade e nomes de campo. `components.test.tsx` (seleção desabilitada durante o processamento). `backup.spec.ts` (arquivo de 65 MiB recusado na interface) |
| 4. Justificativa sem sanitização               | `sanitize.test.ts`: CPF, CNPJ, e-mail, telefones, cartão, senha/token rotulados, UUID, dígitos, tokens longos, chave de recuperação (3 formatos); texto legítimo preservado (datas, valores, palavras comuns); controles/invisíveis/bidi; NFC; 500 caracteres; redação estreita em `before`/`after`. `hardening-audit.test.ts`: o original nunca é gravado nem entra no hash; marcação protegida pelo hash                                                                                                                                                |
| 5. Validação integral do backup                | `hardening-restore.test.ts`: tabela ausente (com SHA e contagens coerentes) e desconhecida; esquema para toda tabela atual; tabela sem esquema ⇒ falha fechada; contagem extra; cabeçalho × conteúdo (data, versão, instalação, `null`); instalação × metadados; metadados obrigatórios; 8 registros inválidos; chave primária e índice único duplicados; derivação dos caminhos únicos; bloqueio de tentativas não restaurado; backup íntegro continua restaurando                                                                                       |

## Fora do escopo da Fase 1

Testes de cálculos de escala, pagamentos, saldos, mapas e relatórios (Fases 2–6); auditoria de acessibilidade
completa com ferramenta automatizada (Fase 7).
