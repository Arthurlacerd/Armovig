/**
 * Regressão — achado 1 (homologação 0.1.1): numeração explícita, hash v2 com
 * seq, compatibilidade v1, âncora nos backups e conferência externa.
 */
import { describe, expect, it } from 'vitest';
import {
  appendAudit,
  AUDIT_HASH_VERSION,
  compareWithAnchor,
  computeAuditHash,
  GENESIS_HASH,
  verifyAuditChain,
  verifyAuditEntries,
} from '../../src/infra/audit/auditLog';
import {
  applyRestore,
  compareAuditWithBackup,
  createBackup,
  decryptBackup,
  parseBackupEnvelope,
  planRestore,
  sealBackup,
} from '../../src/infra/backup/backupService';
import { BackupIntegrityError } from '../../src/infra/backup/format';
import type { AuditRecord } from '../../src/infra/db/records';
import { createTestDb, setupInstalled } from './helpers';

const BACKUP_PASSWORD = 'senha do backup 2026';

async function addEntries(db: ReturnType<typeof createTestDb>, n: number) {
  for (let i = 0; i < n; i++) {
    await appendAudit(db.auditLog, {
      actor: 'G',
      action: `teste.${i}`,
      entity: 'e',
      entityId: '1',
    });
  }
}

/** Entrada no formato 0.1.0 (v1, sem seq no hash). */
function v1Entry(seq: number, prevHash: string, action: string): AuditRecord {
  const base = {
    id: crypto.randomUUID(),
    at: '2026-01-01T00:00:00.000Z',
    actor: 'G',
    action,
    entity: 'e',
    entityId: '1',
    prevHash,
  };
  return { ...base, seq, hash: computeAuditHash(base) };
}

describe('achado 1 — numeração explícita e hash v2', () => {
  it('grava seq contínuo a partir de 1 com hashVersion 2', async () => {
    const db = createTestDb();
    await addEntries(db, 3);
    const rows = await db.auditLog.orderBy('seq').toArray();
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(rows.every((r) => r.hashVersion === AUDIT_HASH_VERSION)).toBe(true);
    const result = await verifyAuditChain(db.auditLog);
    expect(result).toMatchObject({ ok: true, checked: 3, head: { seq: 3, hash: rows[2]!.hash } });
  });

  it('o seq faz parte do hash: renumerar uma entrada é detectado', async () => {
    const db = createTestDb();
    await addEntries(db, 2);
    const rows = await db.auditLog.orderBy('seq').toArray();
    const renumbered = [rows[0]!, { ...rows[1]!, seq: 5 }];
    // Mesmo "reparando" a numeração, o hash não confere.
    expect(verifyAuditEntries(renumbered).ok).toBe(false);
    expect(verifyAuditEntries(rows).ok).toBe(true);
  });

  it('buraco na numeração v2 é detectado (entrada do meio removida e cadeia refeita)', async () => {
    const db = createTestDb();
    await addEntries(db, 3);
    const [a, , c] = await db.auditLog.orderBy('seq').toArray();
    // Atacante remove a nº 2 e recalcula o hash da nº 3 para apontar para a nº 1.
    const forged = { ...c!, prevHash: a!.hash };
    forged.hash = computeAuditHash(forged);
    const result = verifyAuditEntries([a!, forged]);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Numeração interrompida/);
  });

  it('entrada v1 depois de v2 (rebaixamento) é detectada', async () => {
    const db = createTestDb();
    await addEntries(db, 1);
    const [a] = await db.auditLog.orderBy('seq').toArray();
    const downgraded = v1Entry(2, a!.hash, 'x');
    expect(verifyAuditEntries([a!, downgraded]).reason).toMatch(/formato antigo/);
  });

  it('cadeia mista v1 (0.1.0, com saltos) seguida de v2 é aceita', async () => {
    const db = createTestDb();
    const e1 = v1Entry(1, GENESIS_HASH, 'a');
    const e2 = v1Entry(4, e1.hash, 'b'); // salto legítimo do contador do IndexedDB na 0.1.0
    await db.auditLog.bulkAdd([e1, e2]);
    const e3 = await appendAudit(db.auditLog, {
      actor: 'G',
      action: 'c',
      entity: 'e',
      entityId: '1',
    });
    expect(e3.seq).toBe(5);
    expect(e3.prevHash).toBe(e2.hash);
    expect(await verifyAuditChain(db.auditLog)).toMatchObject({ ok: true, checked: 3 });
  });
});

describe('achado 1 — truncamento do final e âncora', () => {
  it('LIMITE DOCUMENTADO: apagar o final passa na verificação local', async () => {
    const db = createTestDb();
    await addEntries(db, 5);
    await db.auditLog.where('seq').above(3).delete();
    expect(await verifyAuditChain(db.auditLog)).toMatchObject({ ok: true, checked: 3 });
  });

  it('LIMITE DOCUMENTADO: apagar o final e gravar entrada nova também passa localmente', async () => {
    const db = createTestDb();
    await addEntries(db, 5);
    await db.auditLog.where('seq').above(3).delete();
    const next = await appendAudit(db.auditLog, {
      actor: 'G',
      action: 'x',
      entity: 'e',
      entityId: '1',
    });
    expect(next.seq).toBe(4); // numeração explícita: sem buraco
    expect((await verifyAuditChain(db.auditLog)).ok).toBe(true);
  });

  it('o backup grava a âncora (último registro) e a conferência externa detecta o truncamento', async () => {
    const db = createTestDb();
    await setupInstalled(db, { production: true });
    await addEntries(db, 4);
    const backup = await createBackup(db, BACKUP_PASSWORD, { appVersion: '0.1.1-test' });
    const env = parseBackupEnvelope(backup.content);
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    const last = (await db.auditLog.orderBy('seq').last())!;
    expect(payload.auditAnchor).toEqual({ seq: last.seq, hash: last.hash });

    expect((await compareAuditWithBackup(db, env, BACKUP_PASSWORD)).comparison.status).toBe(
      'consistente',
    );
    // Trilha cresce depois do backup: continua consistente.
    await addEntries(db, 2);
    expect((await compareAuditWithBackup(db, env, BACKUP_PASSWORD)).comparison.status).toBe(
      'consistente',
    );
    // Truncamento até antes da âncora, com entrada nova por cima: detectado.
    await db.auditLog
      .where('seq')
      .above(last.seq - 2)
      .delete();
    await addEntries(db, 3);
    const check = await compareAuditWithBackup(db, env, BACKUP_PASSWORD);
    expect(check.local.ok).toBe(true); // localmente parece íntegra...
    expect(check.comparison.status).toBe('divergente'); // ...mas não confere com o backup
  });

  it('truncamento sem regravação: status "truncada"', async () => {
    const db = createTestDb();
    await setupInstalled(db, { production: true });
    await addEntries(db, 3);
    const env = parseBackupEnvelope(
      (await createBackup(db, BACKUP_PASSWORD, { appVersion: '0.1.1-test' })).content,
    );
    await db.auditLog.where('seq').above(2).delete();
    const check = await compareAuditWithBackup(db, env, BACKUP_PASSWORD);
    expect(check.comparison.status).toBe('truncada');
  });

  it('compareWithAnchor: casos básicos', () => {
    const a = v1Entry(1, GENESIS_HASH, 'a');
    // 0.1.2: sem âncora não há evidência; nunca "consistente".
    expect(compareWithAnchor([a], null)).toMatchObject({
      status: 'nao_verificavel',
      reason: 'backup_sem_registros',
    });
    expect(compareWithAnchor([a], { seq: 1, hash: a.hash }).status).toBe('consistente');
    expect(compareWithAnchor([a], { seq: 1, hash: 'f'.repeat(64) }).status).toBe('divergente');
    expect(compareWithAnchor([], { seq: 1, hash: a.hash }).status).toBe('truncada');
  });

  it('backup cuja âncora não bate com a trilha contida nele é recusado', async () => {
    const db = createTestDb();
    await setupInstalled(db, { production: true });
    await addEntries(db, 2);
    const env0 = parseBackupEnvelope(
      (await createBackup(db, BACKUP_PASSWORD, { appVersion: '0.1.1-test' })).content,
    );
    const payload = await decryptBackup(env0, BACKUP_PASSWORD);
    const forged = { ...payload, auditAnchor: { seq: 99, hash: 'a'.repeat(64) } };
    const env = parseBackupEnvelope(await sealBackup(forged, BACKUP_PASSWORD));
    expect(() => planRestore(env.header, forged)).toThrow(BackupIntegrityError);
    expect(() => planRestore(env.header, forged)).toThrow(/âncora/);
  });

  it('backup 0.1.0 (sem âncora) continua restaurável', async () => {
    const db = createTestDb();
    await setupInstalled(db, { production: true });
    const env = parseBackupEnvelope(
      (await createBackup(db, BACKUP_PASSWORD, { appVersion: '0.1.1-test' })).content,
    );
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    const legacy = { ...payload };
    delete legacy.auditAnchor;
    expect(planRestore(env.header, legacy).auditAnchor).toBeUndefined();
  });

  it('restaurar backup mais antigo sobre trilha mais longa: numeração contínua, sem falso positivo', async () => {
    const db = createTestDb();
    await setupInstalled(db, { production: true });
    await addEntries(db, 2);
    const backup = await createBackup(db, BACKUP_PASSWORD, { appVersion: '0.1.1-test' });
    await addEntries(db, 20); // contador interno do IndexedDB avança
    const env = parseBackupEnvelope(backup.content);
    const plan = planRestore(env.header, await decryptBackup(env, BACKUP_PASSWORD));
    await applyRestore(db, plan, { actor: 'G', fileName: backup.fileName, appVersion: 'x' });
    await addEntries(db, 1);
    const rows = await db.auditLog.orderBy('seq').toArray();
    expect(rows.map((r) => r.seq)).toEqual(rows.map((_, i) => i + 1));
    expect((await verifyAuditChain(db.auditLog)).ok).toBe(true);
    expect((await compareAuditWithBackup(db, env, BACKUP_PASSWORD)).comparison.status).toBe(
      'consistente',
    );
  });
});

describe('achado 4 — justificativa sanitizada antes do hash', () => {
  it('o texto original nunca é gravado nem entra no hash', async () => {
    const db = createTestDb();
    const secret = '123.456.789-09';
    const entry = await appendAudit(db.auditLog, {
      actor: 'G',
      action: 'teste',
      entity: 'e',
      entityId: '1',
      justification: `Correção do CPF ${secret} a pedido de fulano@empresa.com`,
      after: { nota: `cpf ${secret}` },
    });
    const stored = (await db.auditLog.get(entry.seq))!;
    expect(JSON.stringify(stored)).not.toContain(secret);
    expect(JSON.stringify(stored)).not.toContain('fulano@empresa.com');
    expect(stored.justificationRedacted).toBe(true);
    expect(stored.justification).toContain('[dado removido]');
    expect(computeAuditHash(stored)).toBe(stored.hash);
    expect((await verifyAuditChain(db.auditLog)).ok).toBe(true);
  });

  it('alterar a marcação de redação quebra o hash', async () => {
    const db = createTestDb();
    const entry = await appendAudit(db.auditLog, {
      actor: 'G',
      action: 'teste',
      entity: 'e',
      entityId: '1',
      justification: 'cpf 123.456.789-09',
    });
    const tampered: AuditRecord = { ...entry };
    delete tampered.justificationRedacted;
    expect(verifyAuditEntries([tampered]).ok).toBe(false);
  });
});
