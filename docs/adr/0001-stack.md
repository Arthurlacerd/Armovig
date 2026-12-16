# ADR 0001 — Stack tecnológica

- Status: aceita (Central de Comando, 16/12/2026), condicionada à verificação de versões estáveis.
- Contexto: PWA local-first, offline, uma base IndexedDB, interface em celular/tablet/desktop (Blueprint §1, §14).

## Decisão

TypeScript (strict), React + Vite, PWA com Workbox (vite-plugin-pwa), Dexie sobre IndexedDB, Zod, Leaflet +
OpenStreetMap (quando houver mapas), Vitest e Playwright.

## Verificação de versões (16/12/2026, registro npm)

Fixadas em versões exatas (ver `package.json`). Notas:

- **TypeScript 6.0.3** em vez de 7.0.2 (latest): `typescript-eslint` 8.76 declara suporte a `typescript <6.1`.
  Reavaliar quando o typescript-eslint suportar a 7.x.
- **React Router 8**: `react-router-dom` foi removido; tudo é importado de `react-router`. Exige Node ≥ 22.22.
- **Leaflet 1.9.4**: versão estável verificada; não instalada na Fase 1 (sem mapas).
- `npm audit`: advisories moderados em `glob`/`minimatch` via `workbox-build` (somente build). Corrigido com
  `overrides: { workbox-build: { glob: 15.0.5 } }` após verificar que o workbox-build usa apenas `globSync`,
  presente na 15.x. Resultado: 0 vulnerabilidades; build e testes do SW aprovados.
- A consulta a documentação via Context7 falhou (erro de proxy). As APIs foram conferidas nos pacotes instalados
  (tipos `.d.ts`, CHANGELOG e docs distribuídos com cada pacote).

## Consequências

Ecossistema amplo e estável; build rápido; testes de unidade sem navegador (fake-indexeddb) e E2E reais sobre o
build de produção.
