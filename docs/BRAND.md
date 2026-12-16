# Identidade visual ARMOVIG

Cores oficiais (Blueprint §3), definidas em `src/ui/tokens.css`:

| Token          | Cor       | Uso                                          |
| -------------- | --------- | -------------------------------------------- |
| Preto profundo | `#090A0E` | Fundo principal, login, navegação            |
| Grafite        | `#202127` | Cartões, painéis, divisórias                 |
| Dourado        | `#E9AE35` | Destaques, ações primárias, item ativo, foco |
| Branco         | `#F5F5F5` | Textos principais                            |

Tons intermediários (superfícies e bordas) derivam dessas quatro cores. Contraste do texto principal sobre o
fundo e do preto sobre o dourado atende WCAG AA.

## Logotipo — PENDENTE

O arquivo oficial (vetor SVG ou PNG em alta resolução) **ainda não foi recebido**. Seguindo o Blueprint, o
símbolo não foi redesenhado. Uso provisório:

- marca textual "ARMOVIG" com um monograma "A" (`src/ui/brand/Wordmark.tsx`);
- ícones do PWA gerados a partir de `public/favicon.svg` (`node scripts/generate-icons.mjs`).

Ao receber o arquivo oficial: substituir `public/favicon.svg`, regenerar os ícones e trocar o monograma do
componente `Wordmark`.
