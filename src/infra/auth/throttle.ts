import type { LoginThrottleState } from '../db/records';

/**
 * Atraso progressivo após tentativas incorretas (senha ou chave de recuperação).
 * As 5 primeiras falhas não bloqueiam; depois, 30 s dobrando a cada falha, até 15 min.
 *
 * É uma barreira contra tentativas pela interface. Contra quem copia o banco do
 * dispositivo, a proteção é o custo do PBKDF2 (600 mil iterações por tentativa).
 */
export const FREE_ATTEMPTS = 5;
export const BASE_DELAY_MS = 30_000;
export const MAX_DELAY_MS = 15 * 60_000;

export function delayForFailures(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0;
  return Math.min(BASE_DELAY_MS * 2 ** (failures - FREE_ATTEMPTS), MAX_DELAY_MS);
}

export function registerFailure(state: LoginThrottleState, now: Date): LoginThrottleState {
  const consecutiveFailures = state.consecutiveFailures + 1;
  const delay = delayForFailures(consecutiveFailures);
  return delay > 0
    ? { consecutiveFailures, lockedUntil: new Date(now.getTime() + delay).toISOString() }
    : { consecutiveFailures };
}

export function isLocked(state: LoginThrottleState, now: Date): boolean {
  return state.lockedUntil !== undefined && new Date(state.lockedUntil).getTime() > now.getTime();
}

export const INITIAL_THROTTLE: LoginThrottleState = { consecutiveFailures: 0 };
