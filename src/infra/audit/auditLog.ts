import type { Table } from 'dexie';
import { uuidv7 } from '../../domain/ids';
import { type Clock, nowIso } from '../../domain/time';
import { canonicalJson } from '../../shared/canonicalJson';
import { sha256Hex } from '../crypto/sha256';
import type { AuditRecord } from '../db/records';
import { maskSensitive } from './mask';
import { sanitizeJustification } from './sanitize';

/**
 * Trilha de auditoria append-only com cadeia de hashes (cada entrada inclui o
 * hash da anterior). Alterar, remover do meio ou reordenar entradas quebra a
 * cadeia e é detectado por verifyAuditChain.
 *
 * Hash v2 (0.1.1, ADR 0008): o número `seq` é atribuído explicitamente
 * (último + 1), entra no hash e precisa ser contínuo. Entradas v1 (0.1.0)
 * continuam verificadas com a fórmula original.
 *
 * Limite honesto: sem servidor, quem controla o dispositivo pode apagar as
 * últimas entradas (a cadeia restante continua válida) ou reescrever a cadeia
 * inteira. O truncamento do final só é detectado na conferência contra um
 * backup guardado fora do dispositivo (âncora `{seq, hash}`; compareWithAnchor).
 */
export const GENESIS_HASH = '0'.repeat(64);
export const SYSTEM_ACTOR = 'sistema';
export const AUDIT_HASH_VERSION = 2;

export interface AuditInput {
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  justification?: string;
}

/** Último registro da cadeia: identifica o estado da auditoria num backup. */
export interface AuditAnchor {
  seq: number;
  hash: string;
}

type HashInput = Omit<AuditRecord, 'hash' | 'seq'> & { seq?: number };

export function computeAuditHash(entry: HashInput): string {
  if (entry.hashVersion === AUDIT_HASH_VERSION) {
    return sha256Hex(
      canonicalJson({
        v: AUDIT_HASH_VERSION,
        seq: entry.seq,
        id: entry.id,
        at: entry.at,
        actor: entry.actor,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        before: entry.before,
        after: entry.after,
        justification: entry.justification,
        justificationRedacted: entry.justificationRedacted,
        prevHash: entry.prevHash,
      }),
    );
  }
  // v1 (0.1.0): sem seq.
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
 *
 * Valores sensíveis de before/after são mascarados e a justificativa é
 * sanitizada ANTES do hash: o texto original nunca é gravado.
 */
export async function appendAudit(
  auditLog: Table<AuditRecord, number>,
  input: AuditInput,
  clock?: Clock,
): Promise<AuditRecord> {
  const last = await auditLog.orderBy('seq').last();
  const base: Omit<AuditRecord, 'hash'> = {
    seq: (last?.seq ?? 0) + 1,
    hashVersion: AUDIT_HASH_VERSION,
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
  if (input.justification !== undefined) {
    const sanitized = sanitizeJustification(input.justification);
    if (sanitized.text.length > 0) base.justification = sanitized.text;
    if (sanitized.redacted) base.justificationRedacted = true;
  }
  const record: AuditRecord = { ...base, hash: computeAuditHash(base) };
  await auditLog.add(record);
  return record;
}

export interface AuditVerification {
  ok: boolean;
  checked: number;
  brokenAtSeq?: number;
  reason?: string;
  /** Último registro verificado (`null` se a trilha está vazia). */
  head: AuditAnchor | null;
}

/**
 * Verifica uma sequência de entradas já ordenada por seq:
 * - numeração estritamente crescente; contínua a partir de cada entrada v2
 *   (entradas v1 podem ter saltos, gerados pelo contador do IndexedDB após restaurações);
 * - nenhuma entrada v1 depois de uma v2 (sem rebaixamento de versão);
 * - encadeamento (prevHash) e hash de cada entrada.
 */
export function verifyAuditEntries(entries: readonly AuditRecord[]): AuditVerification {
  let prevHash = GENESIS_HASH;
  let prevSeq = 0;
  let seenV2 = false;
  let checked = 0;
  let head: AuditAnchor | null = null;
  const fail = (entry: AuditRecord, reason: string): AuditVerification => ({
    ok: false,
    checked,
    brokenAtSeq: entry.seq,
    reason,
    head,
  });
  for (const entry of entries) {
    const v2 = entry.hashVersion === AUDIT_HASH_VERSION;
    if (entry.hashVersion !== undefined && !v2) return fail(entry, 'Versão de hash desconhecida.');
    if (!Number.isSafeInteger(entry.seq) || entry.seq <= prevSeq) {
      return fail(entry, 'Numeração fora de ordem ou repetida.');
    }
    if (!v2 && seenV2) return fail(entry, 'Entrada em formato antigo após entradas v2.');
    if (v2 && entry.seq !== prevSeq + 1) {
      return fail(
        entry,
        `Numeração interrompida: esperado nº ${prevSeq + 1}, encontrado nº ${entry.seq}.`,
      );
    }
    if (entry.prevHash !== prevHash) {
      return fail(entry, 'Encadeamento interrompido (entrada removida ou reordenada).');
    }
    if (computeAuditHash(entry) !== entry.hash) return fail(entry, 'Conteúdo da entrada alterado.');
    seenV2 ||= v2;
    prevHash = entry.hash;
    prevSeq = entry.seq;
    head = { seq: entry.seq, hash: entry.hash };
    checked++;
  }
  return { ok: true, checked, head };
}

export async function verifyAuditChain(
  auditLog: Table<AuditRecord, number>,
): Promise<AuditVerification> {
  return verifyAuditEntries(await auditLog.orderBy('seq').toArray());
}

export type AnchorComparison =
  | { status: 'consistente'; anchor: AuditAnchor | null; localHead: AuditAnchor | null }
  | {
      status: 'truncada' | 'divergente';
      anchor: AuditAnchor;
      localHead: AuditAnchor | null;
      message: string;
    };

/**
 * Confere a trilha local contra a âncora de um backup (conferência externa).
 * A trilha local precisa conter o registro `anchor.seq` com o mesmo hash. Como
 * cada hash depende de todos os anteriores, isso confirma também todo o trecho
 * até a âncora (a integridade da cadeia local é verificada à parte).
 */
export function compareWithAnchor(
  localEntries: readonly AuditRecord[],
  anchor: AuditAnchor | null,
): AnchorComparison {
  const last = localEntries.at(-1);
  const localHead = last ? { seq: last.seq, hash: last.hash } : null;
  if (anchor === null) return { status: 'consistente', anchor, localHead };
  const match = localEntries.find((e) => e.seq === anchor.seq);
  if (!match) {
    return {
      status: 'truncada',
      anchor,
      localHead,
      message: `A trilha local termina no registro nº ${localHead?.seq ?? 0}, mas o backup já registrava até o nº ${anchor.seq}. Registros foram apagados ou um backup mais antigo foi restaurado.`,
    };
  }
  if (match.hash !== anchor.hash) {
    return {
      status: 'divergente',
      anchor,
      localHead,
      message: `O registro nº ${anchor.seq} da trilha local difere do registrado no backup. A trilha foi alterada ou substituída.`,
    };
  }
  return { status: 'consistente', anchor, localHead };
}
