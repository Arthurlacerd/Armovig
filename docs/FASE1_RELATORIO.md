# Relatório de entrega — Fase 1 (Fundação)

Data: 16/12/2026 · Versão: 0.1.0 · Schema: 1 · Status: **concluída, aguardando validação**

Escopo autorizado: somente a Fase 1. Nenhum módulo operacional ou financeiro foi iniciado; as áreas das Fases
2–6 aparecem no menu apenas como marcadores "não implementado".

## 1. Arquitetura implementada

PWA local-first em camadas (Blueprint §14): UI React → serviços de aplicação (raiz de composição única) →
regras puras → persistência Dexie/IndexedDB e WebCrypto. A UI não importa o banco (regra de lint). Detalhes:
[ARCHITECTURE.md](ARCHITECTURE.md). Decisões: [ADRs 0001–0007](adr/).

Stack verificada no registro npm em 16/12/2026 e fixada em versões exatas: TypeScript 6.0.3, React 19.3.1,
React Router 8.5.4, Vite 8.4.4, vite-plugin-pwa 2.0.0 / Workbox 7.4.1, Dexie 4.4.7, Zod 4.6.7, Vitest 5.1.2,
Playwright 1.66.0. Leaflet 1.9.4 verificado, não instalado (sem mapas nesta fase). `npm audit`: 0 vulnerabilidades.

**Desvio registrado:** TypeScript 6.0.3 em vez de 7.0.2, porque o typescript-eslint ainda não suporta a 7.x (ADR 0001).

## 2. Estrutura de diretórios

Ver [ARCHITECTURE.md §9](ARCHITECTURE.md#9-estrutura-de-diretórios).

## 3. Modelo inicial de dados

Tabelas `meta`, `keyring`, `admin`, `auditLog`, `backupLog`. Convenções: UUID v7, ISO UTC, somente tipos
JSON, centavos inteiros a partir da Fase 4. Ver [DATA_MODEL.md](DATA_MODEL.md).

## 4. Autenticação e recuperação (B8)

- Chave mestra aleatória, cifrada pela senha (PBKDF2-SHA256, 600 mil iterações) e pela chave de recuperação
  (160 bits, HKDF). Nem a senha nem a chave são armazenadas.
- Configuração inicial em duas etapas: nada é gravado até o usuário confirmar que guardou a chave.
- Login, troca de senha, nova chave de recuperação e recuperação de acesso, que redefine a senha, emite nova
  chave e **preserva os dados**.
- Atraso progressivo após 5 tentativas incorretas; bloqueio por inatividade (1–120 min) e manual; uma aba ativa
  por vez.
- Cifragem de campos e índice cego prontos para a Fase 2.
- Documento: [SECURITY_DATA_AT_REST.md](SECURITY_DATA_AT_REST.md).

## 5. IndexedDB e migrações

Dexie com cadeia versionada; transformações puras reutilizadas no banco e na conversão de backups antigos;
migração destrutiva exige backup exportado antes; banco ou backup mais novo que o app é recusado sem alteração.
Toda operação composta grava dados e auditoria numa única transação.

## 6. Auditoria

Append-only, encadeada por SHA-256, gravada na mesma transação da operação. Registra usuário, data/hora,
entidade, ID, ação, antes/depois com dados sensíveis mascarados, e justificativa. Tela com paginação e botão
"Verificar integridade". Limite: quem controla o dispositivo pode recalcular a cadeia; os backups preservam
cópias independentes dela.

## 7. Backup e restauração (B9)

AES-256-GCM, PBKDF2-SHA256 (600 mil iterações) com senha própria do backup, cabeçalho autenticado (AAD),
SHA-256 do conteúdo, gzip. A restauração passa por validação, resumo do que será substituído, backup
obrigatório do estado atual e confirmação digitada, e é aplicada de forma atômica e auditada. Restauração em
dispositivo novo pela tela inicial. Lembrete de backup e histórico.
Documento: [SECURITY_BACKUP_CRYPTO.md](SECURITY_BACKUP_CRYPTO.md).

## 8. Testes executados (16/12/2026)

| Verificação                   | Comando             | Resultado                                      |
| ----------------------------- | ------------------- | ---------------------------------------------- |
| Tipos (strict)                | `npm run typecheck` | Sem erros                                      |
| Lint (incl. regra de camadas) | `npm run lint`      | Sem erros                                      |
| Unidade + integração          | `npm test`          | **61/61 aprovados** (11 arquivos)              |
| Build de produção + SW        | `npm run build`     | OK; service worker com pré-cache gerado        |
| Ponta a ponta                 | `npm run test:e2e`  | **11/11 aprovados** (desktop, tablet, celular) |
| Dependências                  | `npm audit`         | 0 vulnerabilidades                             |

Cobertura das camadas de domínio e infraestrutura (unidade/integração): auth 90%, backup 90%, crypto 99%,
db 97%, settings 95% de linhas. A interface é coberta pelos testes E2E, que não entram nessa medição.

Matriz requisito × teste: [TEST_PLAN.md](TEST_PLAN.md).

### Problemas encontrados e corrigidos durante os testes

1. No celular, o aviso "Aplicativo pronto para uso offline" cobria o botão "Concluir configuração". Agora o
   aviso some sozinho em 5 s e, em telas pequenas, aparece no topo.
2. Rótulo dos botões "Mostrar/Ocultar" senha confundia leitores de tela e seletores de teste (duplicava o nome
   do campo). Corrigido com `aria-pressed`/`aria-controls`.

## 9. Evidências de funcionamento offline

Teste `tests/e2e/offline.spec.ts`, executado sobre o build de produção:

1. Configura o administrador online; o service worker instala e passa a controlar a página.
2. **Rede desligada** (`context.setOffline(true)`) e página recarregada: o app abre a partir do cache.
3. Login funciona offline; o indicador mostra "Offline — operando localmente".
4. Grava uma configuração offline e a auditoria registra `configuracoes.alteradas`.
5. Navega entre as áreas sem rede.
6. Recarrega ainda offline: o dado persiste.
7. Todas as requisições observadas são da própria origem (nenhuma chamada externa).

Capturas de tela em [`docs/evidencias/fase1/`](evidencias/fase1/):

| Arquivo                         | Conteúdo                                           |
| ------------------------------- | -------------------------------------------------- |
| 01-configuracao-inicial.png     | Tela de configuração inicial                       |
| 02-chave-de-recuperacao.png     | Exibição da chave de recuperação                   |
| 03-aplicativo-autenticado.png   | Aplicativo autenticado (menu e marcadores de fase) |
| 04-recuperacao-de-acesso.png    | Recuperação de acesso                              |
| 05-auditoria-integra.png        | Auditoria com cadeia verificada                    |
| 06-bloqueio-por-inatividade.png | Sessão bloqueada por inatividade                   |
| 07-backup-exportado.png         | Backup cifrado exportado                           |
| 08-restauracao-confirmacao.png  | Restauração: integridade, resumo e confirmação     |
| 09-offline-operando.png         | **Operação offline** com gravação                  |
| 10-responsivo-*.png             | Celular, tablet e desktop                          |

## 10. Limitações e pendências

- **Logotipo oficial não recebido:** marca e ícones são provisórios (monograma "A"), conforme
  [BRAND.md](BRAND.md).
- **Perguntas B1–B7** apresentadas com alternativas e recomendações em
  [BUSINESS_RULES.md §2](BUSINESS_RULES.md). Nenhuma regra operacional foi implementada.
- Testes E2E executados apenas em Chromium. Safari/iOS e Firefox devem ser validados manualmente antes do uso
  em produção; o Safari tem política própria de limpeza de dados de sites (ver ARCHITECTURE §8).
- A documentação das bibliotecas foi conferida nos pacotes instalados, porque a consulta via Context7 falhou
  nesta sessão.
- Backup em JSON/base64 (cerca de 33% maior que binário); o formato binário fica para quando houver anexos.
- O seletor de arquivo nativo aparece no idioma do navegador.

## 11. Próxima etapa

Aguardando: (1) validação desta fundação; (2) respostas B1–B7; (3) logotipo oficial. A Fase 2 (Cadastros) só
começa com autorização.
