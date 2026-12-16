import type { Table } from 'dexie';
import { uuidv7 } from '../../domain/ids';
import { type Clock, nowIso } from '../../domain/time';
import { canonicalJson } from '../../shared/canonicalJson';
import { sha256Hex } from '../crypto/sha256';
import type { AuditRecord } from '../db/records';
import { maskSensitive } from './mask';

/**
 * Trilha de auditoria append-only com cadeia de hashes (cada entrada inclui o
 * hash da anterior). Alterar, remover ou reordenar uma entrada quebra a cadeia e é
 * detectado por verifyAuditChain.
 *
 * Limite honesto: sem servidor, quem controla o dispositivo pode reescrever a
 * cadeia inteira. A cadeia detecta adulteração casual/parcial; a proteção forte
 * vem dos backups cifrados e periódicos (que preservam cópias da cadeia).
 */
export const GENESIS_HASH = '0'.repeat(64);
export const SYSTEM_ACTOR = 'sistema';

export interface AuditInput {
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  justification?: string;
}

export function computeAuditHash(entry: Omit<AuditRecord, 'hash' | 'seq'>): string {
  return sha256Hex(
    canonicalJson({
      id: entry.id,
      at: entry.at,
      actor: entry.actor,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId,
      before: entry.before,
      after: entry.after,
      justification: entry.justification,
      prevHash: entry.prevHash,
    }),
  );
}

/**
 * Acrescenta uma entrada. Deve ser chamada DENTRO da transação da operação
 * auditada (a tabela auditLog precisa estar no escopo), para que operação e
 * auditoria sejam gravadas juntas ou nenhuma delas. Não aguarda nada fora do
 * IndexedDB (o hash é síncrono), preservando a transação.
 */
export async function appendAudit(
  auditLog: Table<AuditRecord, number>,
  input: AuditInput,
  clock?: Clock,
): Promise<AuditRecord> {
  const last = await auditLog.orderBy('seq').last();
  const base: Omit<AuditRecord, 'hash' | 'seq'> = {
    id: uuidv7(),
    at: nowIso(clock),
    actor: input.actor,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId,
    prevHash: last?.hash ?? GENESIS_HASH,
  };
  if (input.before !== undefined) base.before = maskSensitive(input.before);
  if (input.after !== undefined) base.after = maskSensitive(input.after);
  if (input.justification !== undefined) base.justification = input.justification;
  const record: AuditRecord = { ...base, hash: computeAuditHash(base) };
  const seq = await auditLog.add(record);
  return { ...record, seq };
}

export interface AuditVerification {
  ok: boolean;
  checked: number;
  brokenAtSeq?: number;
  reason?: string;
}

/** Verifica uma sequência de entradas já ordenada por seq. */
export function verifyAuditEntries(entries: readonly AuditRecord[]): AuditVerification {
  let prev = GENESIS_HASH;
  let checked = 0;
  for (const entry of entries) {
    if (entry.prevHash !== prev) {
      return {
        ok: false,
        checked,
        brokenAtSeq: entry.seq,
        reason: 'Encadeamento interrompido (entrada removida ou reordenada).',
      };
    }
    if (computeAuditHash(entry) !== entry.hash) {
      return {
        ok: false,
        checked,
        brokenAtSeq: entry.seq,
        reason: 'Conteúdo da entrada alterado.',
      };
    }
    prev = entry.hash;
    checked++;
  }
  return { ok: true, checked };
}

export async function verifyAuditChain(
  auditLog: Table<AuditRecord, number>,
): Promise<AuditVerification> {
  return verifyAuditEntries(await auditLog.orderBy('seq').toArray());
}
