# Changelog

## [0.1.1] — 16/12/2026 — Fortalecimento da Fase 1 (revisão de homologação)

Corrige os cinco achados da revisão estática do commit `2bfacee`. Detalhes em ADR 0008 e no relatório
`docs/FASE1_FORTALECIMENTO_0.1.1.md`. Sem funcionalidades novas de negócio; a Fase 2 permanece bloqueada.

### Segurança

- **KDF**: política de produção de 600.000 a 10.000.000 iterações PBKDF2, validada antes de qualquer
  derivação. Também são validados sal (16 bytes), IV (12 bytes), blocos cifrados e contexto HKDF.
  - Um chaveiro adulterado gera "chaveiro inválido" imediatamente, sem travar e sem contar tentativa.
  - O app não gera backup fora da política.
- **Limites de importação**:
  - arquivo de 64 MiB, conferido antes da leitura;
  - descompressão com contador: 256 MiB e taxa de 100:1 após 1 MiB;
  - 2.000.000 registros, strings de 1 MiB e profundidade 32;
  - envelope, cabeçalho e payload estritos;
  - seleção de arquivo desabilitada durante o processamento.
- **Validação integral do backup**:
  - conjunto exato de tabelas;
  - contagens com as mesmas tabelas;
  - coerência entre cabeçalho, conteúdo e metadados da instalação;
  - esquema estrito por registro, com falha fechada;
  - unicidade de chaves e índices únicos.
- **Auditoria**:
  - numeração explícita e contínua;
  - hash v2 com `seq`, mantendo a compatibilidade com v1;
  - detecção de buracos e de rebaixamento de versão;
  - âncora `{seq, hash}` em cada backup, conferida na restauração;
  - nova opção "Conferir com um backup", que detecta o truncamento do final da trilha;
  - último registro exibido após a verificação.
- **Justificativas da auditoria**: sanitização automática e conservadora (dados pessoais, segredos, controles,
  500 caracteres) antes do hash. O original nunca é gravado. Textos em `before`/`after` têm redação estreita
  de CPF, CNPJ, e-mail, chave de recuperação e "senha: …".

### Alterado

- A restauração não traz o estado de tentativas de login do backup.
- Nome do administrador limitado a 120 caracteres.
- `AppServices.backup.readFile` recebe o arquivo (`Blob`) em vez do texto.
- Novo `AppServices.audit.verifyAgainstBackup`.

### Testes

- 148 testes de unidade/integração (eram 61), com regressão para todos os achados.
- 12 testes ponta a ponta (eram 11), incluindo arquivo de 65 MiB recusado e conferência da auditoria com um
  backup.

## [0.1.0] — 16/12/2026 — Fase 1: Fundação

### Adicionado

- Projeto TypeScript + React 19 + Vite 8 + PWA (Workbox) com dependências fixadas e auditadas.
- Design system ARMOVIG (preto, grafite, dourado, branco), layout responsivo com menu lateral/gaveta.
- Navegação com todas as áreas do Blueprint §4; módulos futuros sinalizados com a fase prevista.
- IndexedDB (Dexie) com schema versionado, migrações (aditivas/destrutivas), inspeção e bloqueios de segurança.
- Configuração inicial do administrador único com chave de recuperação (B8).
- Login, troca de senha, recuperação de acesso, nova chave de recuperação, atraso progressivo, bloqueio por
  inatividade e manual.
- Hierarquia de chaves (MK + KEKs) e cifragem de campos com índice cego, prontos para a Fase 2.
- Trilha de auditoria encadeada por SHA-256, gravada na mesma transação, com verificação de integridade.
- Backup cifrado obrigatório (B9): AES-256-GCM, PBKDF2-SHA256 600k, AAD do cabeçalho, SHA-256 do conteúdo.
- Restauração com validação, resumo, backup prévio obrigatório, confirmação e aplicação atômica; restauração em
  dispositivo novo pela tela inicial.
- Lembrete de backup, painel de armazenamento (persistência e cota), tela Sobre.
- Uma aba ativa por vez (Web Locks); aviso de nova versão sem atualização forçada.
- CSP restritiva no build; nenhuma requisição externa.
- Documentação: arquitetura, modelo de dados, regras de negócio (com B1–B7 para decisão), segurança de backup e
  de dados em repouso, roadmap, plano de testes, ADRs 0001–0007, identidade visual.
- 61 testes de unidade/integração e 11 testes ponta a ponta.
