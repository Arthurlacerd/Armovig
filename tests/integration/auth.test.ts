import { describe, expect, it } from 'vitest';
import { verifyAuditChain } from '../../src/infra/audit/auditLog';
import {
  AlreadyInitializedError,
  InvalidCredentialsError,
  InvalidRecoveryKeyError,
  NotInitializedError,
  PasswordPolicyError,
  ThrottledError,
} from '../../src/infra/auth/errors';
import { decryptField, encryptField } from '../../src/infra/crypto/fieldCipher';
import { createAuth, createTestDb, PASSWORD, setupInstalled } from './helpers';

describe('configuração inicial', () => {
  it('nada é gravado até o usuário confirmar que guardou a chave de recuperação', async () => {
    const db = createTestDb();
    const auth = createAuth(db);
    expect(await auth.isInitialized()).toBe(false);
    const pending = await auth.prepareSetup({ displayName: 'Gestor', password: PASSWORD });
    expect(pending.recoveryKey).toMatch(/^(\w{4}-){7}\w{4}$/);
    expect(await auth.isInitialized()).toBe(false);
    pending.discard();
    await expect(pending.commit()).rejects.toThrow();
    expect(await db.keyring.count()).toBe(0);
  });

  it('grava chaveiro, administrador, configurações e auditoria juntos', async () => {
    const db = createTestDb();
    const { session } = await setupInstalled(db);
    expect(session.adminName).toBe('Gestor Teste');
    expect(await db.keyring.count()).toBe(1);
    expect(await db.admin.count()).toBe(1);
    const audit = await db.auditLog.toArray();
    expect(audit.map((a) => a.action)).toEqual(['instalacao.concluida']);
    const raw = JSON.stringify(await db.keyring.toArray());
    expect(raw).not.toContain(PASSWORD);
  });

  it('impede reconfigurar e valida a senha', async () => {
    const db = createTestDb();
    const auth = createAuth(db);
    await expect(
      auth.prepareSetup({ displayName: 'Gestor', password: 'curta' }),
    ).rejects.toBeInstanceOf(PasswordPolicyError);
    await setupInstalled(db);
    await expect(
      auth.prepareSetup({ displayName: 'Outro', password: PASSWORD }),
    ).rejects.toBeInstanceOf(AlreadyInitializedError);
  });

  it('login antes da configuração é recusado', async () => {
    await expect(createAuth(createTestDb()).login(PASSWORD)).rejects.toBeInstanceOf(
      NotInitializedError,
    );
  });
});

describe('login', () => {
  it('aceita a senha correta, recusa a incorreta e audita ambos', async () => {
    const db = createTestDb();
    const { auth } = await setupInstalled(db);
    await expect(auth.login('senha-errada-xyz')).rejects.toBeInstanceOf(InvalidCredentialsError);
    const session = await auth.login(PASSWORD);
    expect(session.keys.dataKey.extractable).toBe(false);
    const actions = (await db.auditLog.orderBy('seq').toArray()).map((a) => a.action);
    expect(actions).toEqual(['instalacao.concluida', 'auth.login.falhou', 'auth.login']);
    expect((await verifyAuditChain(db.auditLog)).ok).toBe(true);
  });

  it('bloqueia temporariamente após 5 falhas consecutivas, inclusive para a senha correta', async () => {
    const db = createTestDb();
    let now = new Date('2026-12-16T12:00:00.000Z');
    const auth = createAuth(db, () => now);
    await (await auth.prepareSetup({ displayName: 'Gestor', password: PASSWORD })).commit();
    for (let i = 0; i < 5; i++) {
      await expect(auth.login('senha-errada-xyz')).rejects.toBeInstanceOf(InvalidCredentialsError);
    }
    await expect(auth.login(PASSWORD)).rejects.toBeInstanceOf(ThrottledError);
    expect(await auth.getLockedUntil()).toBe('2026-12-16T12:00:30.000Z');
    now = new Date('2026-12-16T12:00:31.000Z');
    await expect(auth.login(PASSWORD)).resolves.toBeDefined();
    expect(await auth.getLockedUntil()).toBeUndefined();
  });
});

describe('troca de senha', () => {
  it('exige a senha atual, troca e preserva os dados cifrados', async () => {
    const db = createTestDb();
    const { auth, session } = await setupInstalled(db);
    const enc = await encryptField(session.keys, 't', 'f', '1', 'valor sensível');
    await expect(
      auth.changePassword(session, 'senha-errada-xyz', 'nova senha muito boa'),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
    await auth.changePassword(session, PASSWORD, 'nova senha muito boa');
    await expect(auth.login(PASSWORD)).rejects.toBeInstanceOf(InvalidCredentialsError);
    const s2 = await auth.login('nova senha muito boa');
    expect(await decryptField(s2.keys, 't', 'f', '1', enc)).toBe('valor sensível');
  });
});

describe('recuperação de acesso (B8)', () => {
  it('recupera com a chave, define nova senha, emite nova chave e preserva os dados', async () => {
    const db = createTestDb();
    const { auth, session, recoveryKey } = await setupInstalled(db);
    const enc = await encryptField(session.keys, 'employees', 'cpf', 'e1', '111.222.333-44');
    const before = await db.auditLog.count();

    const pending = await auth.prepareRecovery(recoveryKey.toLowerCase(), 'senha nova apos perda');
    expect(pending.recoveryKey).not.toBe(recoveryKey);
    const recovered = await pending.commit();

    expect(await decryptField(recovered.keys, 'employees', 'cpf', 'e1', enc)).toBe(
      '111.222.333-44',
    );
    await expect(auth.login(PASSWORD)).rejects.toBeInstanceOf(InvalidCredentialsError);
    await expect(auth.login('senha nova apos perda')).resolves.toBeDefined();
    // a chave usada deixa de valer; a nova funciona
    await expect(auth.prepareRecovery(recoveryKey, 'outra senha qualquer')).rejects.toBeInstanceOf(
      InvalidRecoveryKeyError,
    );
    const again = await auth.prepareRecovery(pending.recoveryKey, 'outra senha qualquer');
    again.discard();
    const actions = (await db.auditLog.orderBy('seq').toArray()).map((a) => a.action);
    expect(actions).toContain('auth.recuperacao.usada');
    expect(await db.auditLog.count()).toBeGreaterThan(before);
    expect((await verifyAuditChain(db.auditLog)).ok).toBe(true);
  });

  it('se a recuperação não for confirmada, nada muda', async () => {
    const db = createTestDb();
    const { auth, recoveryKey } = await setupInstalled(db);
    const pending = await auth.prepareRecovery(recoveryKey, 'senha nova apos perda');
    pending.discard();
    await expect(auth.login(PASSWORD)).resolves.toBeDefined();
  });

  it('chave com formato inválido ou incorreta é recusada', async () => {
    const db = createTestDb();
    const { auth } = await setupInstalled(db);
    await expect(auth.prepareRecovery('ABCD', 'senha nova apos perda')).rejects.toBeInstanceOf(
      InvalidRecoveryKeyError,
    );
    await expect(
      auth.prepareRecovery('0000-0000-0000-0000-0000-0000-0000-0000', 'senha nova apos perda'),
    ).rejects.toBeInstanceOf(InvalidRecoveryKeyError);
  });

  it('gerar nova chave de recuperação invalida a anterior', async () => {
    const db = createTestDb();
    const { auth, session, recoveryKey } = await setupInstalled(db);
    const pending = await auth.prepareRecoveryKeyRotation(session, PASSWORD);
    await pending.commit();
    await expect(auth.prepareRecovery(recoveryKey, 'senha nova apos perda')).rejects.toBeInstanceOf(
      InvalidRecoveryKeyError,
    );
    (await auth.prepareRecovery(pending.recoveryKey, 'senha nova apos perda')).discard();
  });
});
