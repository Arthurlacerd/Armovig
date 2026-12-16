# Arquitetura — ERP ARMOVIG

Versão: 0.1.0 (Fase 1 — Fundação) · Schema do banco: 1

## 1. Visão geral

PWA **local-first**: empresa única, administrador único, sem servidor e sem sincronização (Blueprint §2, §14).
Todo o processamento e armazenamento acontecem no navegador do dispositivo; o backup cifrado é o único meio
de levar os dados para fora dele.

```
┌──────────────────────────── navegador (uma aba ativa) ─────────────────────────────┐
│  UI (React)            src/ui, src/modules/*/ui, src/app                            │
│     │  usa apenas serviços (proibido importar Dexie/infra/db — regra de lint)       │
│     ▼                                                                               │
│  Serviços de aplicação  src/infra/app/appServices.ts  (raiz de composição)          │
│     │  AuthService · SettingsService · backup · auditoria · armazenamento           │
│     ▼                                                                               │
│  Domínio / regras puras src/domain, src/infra/auth/{throttle,passwordPolicy},       │
│                         src/infra/db/migrations (transformações puras)              │
│     ▼                                                                               │
│  Persistência           src/infra/db (Dexie 4 → IndexedDB, transações, migrações)   │
│  Criptografia           src/infra/crypto (WebCrypto: AES-GCM, PBKDF2, HKDF, HMAC)   │
│  Service Worker         Workbox (pré-cache do app shell; nenhuma chamada externa)   │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

Camadas do Blueprint §14 e onde estão:

| Camada                      | Onde                                                            | Observação                                           |
| --------------------------- | --------------------------------------------------------------- | ---------------------------------------------------- |
| Interface                   | `src/ui`, `src/modules/*/ui`, `src/app`                         | Componentes, telas, navegação, acessibilidade        |
| Aplicação / use cases       | `src/infra/app`, serviços em `src/infra/{auth,backup,settings}` | Orquestram transação + auditoria                     |
| Domínio                     | `src/domain`, funções puras de política                         | Sem dependência de navegador ou banco                |
| Repositórios                | Serviços com acesso tipado às tabelas                           | Na Fase 2, cada módulo ganha `repository.ts` próprio |
| Persistência                | `src/infra/db`                                                  | IndexedDB via Dexie, migrações versionadas           |
| Serviços externos opcionais | —                                                               | Nenhum na Fase 1 (mapas entram na Fase 2/6)          |

## 2. Stack (versões verificadas em 16/12/2026 no registro npm)

| Pacote                     | Versão                                                               | Papel                                                                       |
| -------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| TypeScript                 | 6.0.3                                                                | Linguagem (strict). 7.0 não usado: typescript-eslint exige < 6.1 (ADR 0001) |
| React / React DOM          | 19.3.1                                                               | Interface                                                                   |
| React Router               | 8.5.4                                                                | Rotas (HashRouter: funciona offline sem reescrita de servidor)              |
| Vite                       | 8.4.4                                                                | Build/dev server                                                            |
| vite-plugin-pwa / Workbox  | 2.0.0 / 7.4.1                                                        | Service worker (generateSW, `registerType: 'prompt'`)                       |
| Dexie                      | 4.4.7                                                                | IndexedDB                                                                   |
| Zod                        | 4.6.7                                                                | Validação de backups e configurações                                        |
| Leaflet                    | 1.9.4 (verificada; **não instalada** — entra com o módulo de postos) | Mapas                                                                       |
| Vitest                     | 5.1.2                                                                | Testes de unidade/integração (fake-indexeddb 6.2.9, jsdom 31.3.0)           |
| Playwright                 | 1.66.0                                                               | Testes ponta a ponta, offline e responsividade                              |
| ESLint / typescript-eslint | 10.17.0 / 8.76.0                                                     | Qualidade e regras de arquitetura                                           |

Override de segurança: `workbox-build → glob 15.0.5` (corrige advisories moderados em dependência de build;
`npm audit`: 0 vulnerabilidades). Dependências fixadas em versões exatas.

## 3. Inicialização

1. **Instância única** (Web Locks): se outra aba já está aberta, esta mostra aviso e não abre o banco.
2. **Inspeção do banco** (modo dinâmico, sem upgrade): existe? qual versão? há migração pendente?
   - banco de versão **mais nova** que o app → bloqueio sem alterar nada;
   - migração **destrutiva** pendente → tela obrigatória de backup antes de atualizar;
   - caso contrário → abre/atualiza o banco e registra `schema.migrado` na auditoria quando aplicável.
3. **Autenticação**: sem chaveiro → configuração inicial (ou restaurar backup); com chaveiro → login.
4. **Sessão**: chaves em memória; bloqueio manual, por inatividade ou após restauração.

## 4. Persistência e transações

- Todas as operações compostas usam **uma transação Dexie** com todas as tabelas envolvidas, incluindo
  `auditLog`. Se qualquer parte falhar, nada é gravado (teste: `audit.test.ts`).
- **Nada externo ao IndexedDB é aguardado dentro de uma transação** (o IndexedDB encerra transações ociosas).
  Criptografia assíncrona é feita **antes** de abrir a transação; o hash da auditoria usa SHA-256 síncrono
  (`src/infra/crypto/sha256.ts`, validado contra a implementação nativa).
- Valores persistidos são sempre serializáveis em JSON (sem `Date`/`Blob`/`Uint8Array`), o que torna o backup
  fiel e simples. Datas em ISO 8601 UTC; IDs em UUID v7; dinheiro (Fase 4+) em centavos inteiros.

## 5. Migrações

Ver `DATA_MODEL.md §4` e ADR 0006. Resumo: cadeia versionada em `src/infra/db/migrations.ts`; transformações
puras por tabela reutilizadas no upgrade do banco **e** na conversão de backups antigos; migração destrutiva
exige backup exportado antes.

## 6. PWA e offline

- Workbox pré-cacheia HTML, JS, CSS, ícones e manifesto. Após a primeira visita, o app abre sem rede.
- `registerType: 'prompt'`: nova versão só é ativada quando o usuário clica "Atualizar" — nunca no meio de uma
  operação.
- **CSP** no build de produção: `default-src 'self'`; nenhuma origem externa. A Fase 1 não faz nenhuma requisição
  de rede além dos próprios arquivos do app (verificado no teste offline).
- Mapas (fases futuras) serão um adaptador opcional; sua falha nunca bloqueará o ERP.

## 7. Sessão e segurança

Ver `SECURITY_DATA_AT_REST.md` (proteção local) e `SECURITY_BACKUP_CRYPTO.md` (backups).

## 8. Limites conhecidos

| Limite                                           | Consequência                                         | Mitigação                                                           |
| ------------------------------------------------ | ---------------------------------------------------- | ------------------------------------------------------------------- |
| Dados só no navegador                            | Limpar dados do site/perder o dispositivo apaga tudo | Backup cifrado com lembrete; armazenamento persistente solicitado   |
| Safari/iOS pode apagar dados de sites não usados | Perda em uso esporádico pelo navegador               | Instalar como app (tela inicial) e exportar backups                 |
| Cota do navegador                                | Anexos grandes (Fase 2+) podem esgotar espaço        | Painel de uso/cota; estratégia de anexos a definir em ADR na Fase 2 |
| Uma aba por vez                                  | Segunda aba fica bloqueada                           | Intencional (integridade)                                           |
| Sem sincronização entre dispositivos             | Cada dispositivo é uma base independente             | Fora do escopo (Blueprint §14); transporte via backup               |

## 9. Estrutura de diretórios

```
Armovig/
├─ index.html                  ponto de entrada (CSP aplicada no build)
├─ public/                     favicon e ícones PWA (provisórios — ver BRAND.md)
├─ scripts/generate-icons.mjs  gera os PNGs a partir do SVG
├─ src/
│  ├─ main.tsx                 bootstrap React
│  ├─ app/                     inicialização, sessão, rotas, layout, navegação, atualização do SW
│  ├─ domain/                  ids (UUID v7), política de datas
│  ├─ shared/                  bytes/base64, JSON canônico
│  ├─ infra/
│  │  ├─ app/                  raiz de composição (serviços expostos à UI)
│  │  ├─ audit/                trilha encadeada + máscara de dados sensíveis
│  │  ├─ auth/                 autenticação, recuperação, política de senha, atraso progressivo
│  │  ├─ backup/               formato, exportação, validação, restauração, compressão
│  │  ├─ crypto/               AES-GCM, KDFs, chaveiro, chave de recuperação, campos cifrados, SHA-256
│  │  ├─ db/                   Dexie, registros, migrações, inspeção
│  │  ├─ settings/             configurações do sistema
│  │  └─ storage/              persistência e cota do navegador
│  ├─ modules/
│  │  ├─ auth/ui/              configuração inicial, login, recuperação
│  │  ├─ backup/ui/            exportação e assistente de restauração
│  │  ├─ settings/ui/          segurança, backup, auditoria, armazenamento, sobre
│  │  └─ placeholders/ui/      áreas das fases 2–6 (ainda não implementadas)
│  └─ ui/                      design system: tokens, CSS global, componentes, marca
├─ tests/
│  ├─ unit/                    regras puras, criptografia síncrona, componentes
│  ├─ integration/             IndexedDB (fake-indexeddb), WebCrypto, backup, migrações
│  └─ e2e/                     Playwright: fluxos, offline, responsividade
└─ docs/                       documentação, ADRs e evidências
```
