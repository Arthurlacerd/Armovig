# ARMOVIG ERP

ERP de gestão operacional e financeira da ARMOVIG — aplicação **PWA local-first**: funciona offline, guarda os
dados apenas no dispositivo (IndexedDB) e usa backups cifrados para portabilidade.

> **Status:** Fase 1 (Fundação) concluída e aguardando validação. Módulos operacionais e financeiros ainda não
> foram implementados.

## Requisitos

- Node.js ≥ 22.22 (exigência do React Router 8 e do Vitest 5)
- Navegador moderno com IndexedDB, WebCrypto, Service Worker e Compression Streams (Chrome/Edge 103+,
  Firefox 113+, Safari 16.4+)

## Uso

```bash
npm ci
npm run dev        # desenvolvimento em http://localhost:5173
npm run build      # build de produção em dist/
npm run preview    # serve o build em http://localhost:4173 (service worker ativo)
```

Para instalar como aplicativo, abra o build servido por HTTPS (ou localhost) e use "Instalar app" /
"Adicionar à tela inicial". O conteúdo de `dist/` é estático e pode ser servido por qualquer servidor HTTPS.

## Qualidade

```bash
npm run typecheck && npm run lint && npm test && npm run test:e2e
```

Detalhes em [docs/TEST_PLAN.md](docs/TEST_PLAN.md).

## Documentação

| Documento                                                                | Conteúdo                                             |
| ------------------------------------------------------------------------ | ---------------------------------------------------- |
| [docs/00_ANALISE_INICIAL.md](docs/00_ANALISE_INICIAL.md)                 | Análise pré-implementação                            |
| [docs/FASE1_RELATORIO.md](docs/FASE1_RELATORIO.md)                       | Relatório de entrega da Fase 1                       |
| [docs/FASE1_FORTALECIMENTO_0.1.1.md](docs/FASE1_FORTALECIMENTO_0.1.1.md) | Fortalecimento 0.1.1 (revisão de homologação)        |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                             | Arquitetura, stack, estrutura de diretórios, limites |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md)                                 | Modelo de dados e migrações                          |
| [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md)                         | Decisões aprovadas e perguntas B1–B7 pendentes       |
| [docs/SECURITY_DATA_AT_REST.md](docs/SECURITY_DATA_AT_REST.md)           | Proteção dos dados no IndexedDB, senha e recuperação |
| [docs/SECURITY_BACKUP_CRYPTO.md](docs/SECURITY_BACKUP_CRYPTO.md)         | Criptografia e formato dos backups                   |
| [docs/ROADMAP.md](docs/ROADMAP.md)                                       | Fases e dependências                                 |
| [docs/TEST_PLAN.md](docs/TEST_PLAN.md)                                   | Plano e matriz de testes                             |
| [docs/CHANGELOG.md](docs/CHANGELOG.md)                                   | Histórico de versões                                 |
| [docs/BRAND.md](docs/BRAND.md)                                           | Identidade visual (logo oficial pendente)            |
| [docs/adr/](docs/adr/)                                                   | Architecture Decision Records                        |

## Avisos importantes

- **Os dados existem só neste navegador/dispositivo.** Exporte backups cifrados com frequência e guarde-os em
  outro local.
- **Guarde a chave de recuperação** gerada na configuração inicial. Sem a senha e sem a chave, os dados
  protegidos não podem ser abertos por ninguém.
- **A senha do backup não é armazenada.** Sem ela, o arquivo de backup não pode ser restaurado.
