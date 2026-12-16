# ADR 0005 — Datas, horários e fuso

- Status: aceita (Fase 1); detalhamento operacional na Fase 3.

## Decisão

- Instantes gravados em UTC, ISO 8601 com milissegundos.
- Registros cujo horário local importa (escalas, ponto) guardarão também o fuso IANA (padrão
  `America/Sao_Paulo`), permitindo virada de dia e eventual horário de verão corretos.
- Exibição em pt-BR, no fuso do dispositivo.
- Durações sempre calculadas a partir de data/hora completas, nunca só `HH:mm` (Blueprint §11).
