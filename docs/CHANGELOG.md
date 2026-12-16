# Changelog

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
