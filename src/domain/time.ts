/**
 * Política de datas (ADR 0005):
 * - Instantes são gravados em UTC, ISO 8601 com milissegundos (`2026-12-16T15:00:00.000Z`).
 * - Quando o horário local importar para regra de negócio (escalas, ponto — Fase 3),
 *   o registro guarda também o fuso IANA em que foi lançado.
 * - A exibição usa o fuso do dispositivo, em pt-BR.
 */
export const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

export type Clock = () => Date;
export const systemClock: Clock = () => new Date();

export function nowIso(clock: Clock = systemClock): string {
  return clock().toISOString();
}

export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

export function formatDateTime(iso: string, timeZone: string = deviceTimeZone()): string {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone,
  }).format(new Date(iso));
}
