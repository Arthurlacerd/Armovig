import { describe, expect, it } from 'vitest';
import { appendAudit, GENESIS_HASH, verifyAuditChain } from '../../src/infra/audit/auditLog';
import { MASK } from '../../src/infra/audit/mask';
import { createTestDb } from './helpers';

describe('auditoria encadeada', () => {
  it('encadeia hashes, mascara dados sensíveis e verifica a cadeia', async () => {
    const db = createTestDb();
    const a = await appendAudit(db.auditLog, {
      actor: 'Gestor',
      action: 'teste.criado',
      entity: 'teste',
      entityId: '1',
      after: { nome: 'x', senha: 'segredo' },
    });
    const b = await appendAudit(db.auditLog, {
      actor: 'Gestor',
      action: 'teste.alterado',
      entity: 'teste',
      entityId: '1',
      before: { valor: 1 },
      after: { valor: 2 },
      justification: 'correção',
    });
    expect(a.prevHash).toBe(GENESIS_HASH);
    expect(b.prevHash).toBe(a.hash);
    expect((a.after as Record<string, unknown>).senha).toBe(MASK);
    expect(await verifyAuditChain(db.auditLog)).toEqual({
      ok: true,
      checked: 2,
      head: { seq: 2, hash: b.hash },
    });
  });

  it('detecta conteúdo alterado', async () => {
    const db = createTestDb();
    await appendAudit(db.auditLog, {
      actor: 'G',
      action: 'a',
      entity: 'e',
      entityId: '1',
      after: { v: 1 },
    });
    await appendAudit(db.auditLog, { actor: 'G', action: 'b', entity: 'e', entityId: '1' });
    const first = (await db.auditLog.orderBy('seq').first())!;
    await db.auditLog.update(first.seq!, { after: { v: 999 } });
    const result = await verifyAuditChain(db.auditLog);
    expect(result.ok).toBe(false);
    expect(result.brokenAtSeq).toBe(first.seq);
  });

  it('detecta entrada removida', async () => {
    const db = createTestDb();
    for (const action of ['a', 'b', 'c']) {
      await appendAudit(db.auditLog, { actor: 'G', action, entity: 'e', entityId: '1' });
    }
    const middle = (await db.auditLog.orderBy('seq').toArray())[1]!;
    await db.auditLog.delete(middle.seq!);
    expect((await verifyAuditChain(db.auditLog)).ok).toBe(false);
  });

  it('a auditoria é gravada na MESMA transação: se a operação falha, nada fica registrado', async () => {
    const db = createTestDb();
    await expect(
      db.transaction('rw', [db.meta, db.auditLog], async () => {
        await db.meta.put({ key: 'x', value: 1, updatedAt: new Date().toISOString() });
        await appendAudit(db.auditLog, { actor: 'G', action: 'x', entity: 'e', entityId: '1' });
        throw new Error('falha simulada');
      }),
    ).rejects.toThrow('falha simulada');
    expect(await db.meta.count()).toBe(0);
    expect(await db.auditLog.count()).toBe(0);
  });
});
