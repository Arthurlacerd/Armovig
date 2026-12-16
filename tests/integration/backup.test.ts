import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CURRENT_ROW_SCHEMAS } from '../../src/infra/backup/rowSchemas';
import { appendAudit, verifyAuditChain } from '../../src/infra/audit/auditLog';
import {
  applyRestore,
  createBackup,
  decryptBackup,
  parseBackupEnvelope,
  planRestore,
} from '../../src/infra/backup/backupService';
import {
  BackupFormatError,
  BackupIntegrityError,
  BackupTooNewError,
  WrongBackupPasswordError,
} from '../../src/infra/backup/format';
import type { MigrationStep } from '../../src/infra/db/migrations';
import { MIGRATIONS } from '../../src/infra/db/migrations';
import { InvalidCredentialsError } from '../../src/infra/auth/errors';
import { decryptField, encryptField } from '../../src/infra/crypto/fieldCipher';
import {
  createAuth,
  createTestDb,
  PASSWORD,
  setupInstalled,
  TEST_BACKUP_ITERATIONS,
} from './helpers';

const BACKUP_PASSWORD = 'senha do backup 2026';
const opts = { appVersion: '0.1.0-test', pbkdf2Iterations: TEST_BACKUP_ITERATIONS };

async function installedWithBackup() {
  const db = createTestDb();
  const ctx = await setupInstalled(db, { production: true });
  const backup = await createBackup(db, BACKUP_PASSWORD, opts);
  return { db, ...ctx, backup };
}

describe('backup cifrado (B9)', () => {
  it('não expõe dados em claro e usa AES-256-GCM com PBKDF2-SHA256', async () => {
    const { backup } = await installedWithBackup();
    expect(backup.content).not.toContain('Gestor Teste');
    expect(backup.content).not.toContain('passwordWrap');
    const env = parseBackupEnvelope(backup.content);
    expect(env.header.cipher).toMatchObject({ name: 'AES-GCM', keyLength: 256, tagLength: 128 });
    expect(env.header.kdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256' });
    expect(backup.fileName).toMatch(/^armovig-backup-\d{8}-\d{6}\.armovig-backup$/);
  });

  it('ida e volta: restaura em dispositivo limpo e o acesso original funciona com os dados preservados', async () => {
    const { session, backup, recoveryKey } = await installedWithBackup();
    const enc = await encryptField(session.keys, 'employees', 'cpf', 'e1', '999.888.777-66');

    const env = parseBackupEnvelope(backup.content);
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    const plan = planRestore(env.header, payload);
    expect(plan.adminName).toBe('Gestor Teste');
    expect(plan.auditChain.ok).toBe(true);

    const fresh = createTestDb();
    await applyRestore(fresh, plan, {
      actor: 'Gestor Teste',
      fileName: backup.fileName,
      appVersion: 'x',
    });
    const auth = createAuth(fresh);
    const restored = await auth.login(PASSWORD);
    expect(await decryptField(restored.keys, 'employees', 'cpf', 'e1', enc)).toBe('999.888.777-66');
    (await auth.prepareRecovery(recoveryKey, 'nova senha de teste')).discard();

    const audit = await fresh.auditLog.orderBy('seq').toArray();
    expect(audit.at(-2)?.action).toBe('backup.restaurado');
    expect((await verifyAuditChain(fresh.auditLog)).ok).toBe(true);
    expect(await fresh.backupLog.where('kind').equals('restore').count()).toBe(1);
  });

  it('substitui integralmente o estado atual (sem mistura de dados)', async () => {
    const { backup } = await installedWithBackup();
    const other = createTestDb();
    const otherAuth = createAuth(other);
    await (
      await otherAuth.prepareSetup({ displayName: 'Outro Gestor', password: 'outra senha forte' })
    ).commit();
    await appendAudit(other.auditLog, { actor: 'x', action: 'extra', entity: 'e', entityId: '1' });

    const env = parseBackupEnvelope(backup.content);
    const plan = planRestore(env.header, await decryptBackup(env, BACKUP_PASSWORD));
    await applyRestore(other, plan, {
      actor: 'Outro Gestor',
      fileName: backup.fileName,
      appVersion: 'x',
    });
    expect((await other.admin.get('admin'))?.displayName).toBe('Gestor Teste');
    expect((await other.auditLog.toArray()).some((a) => a.action === 'extra')).toBe(false);
    await expect(createAuth(other).login('outra senha forte')).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
  });

  it('senha incorreta é recusada sem revelar nada', async () => {
    const { backup } = await installedWithBackup();
    const env = parseBackupEnvelope(backup.content);
    await expect(decryptBackup(env, 'senha errada do backup')).rejects.toBeInstanceOf(
      WrongBackupPasswordError,
    );
  });

  it('cabeçalho adulterado (AAD) ou conteúdo alterado impedem a abertura', async () => {
    const { backup } = await installedWithBackup();
    const env = JSON.parse(backup.content);
    env.header.appVersion = '9.9.9';
    await expect(
      decryptBackup(parseBackupEnvelope(JSON.stringify(env)), BACKUP_PASSWORD),
    ).rejects.toBeInstanceOf(WrongBackupPasswordError);
    const env2 = JSON.parse(backup.content);
    const ct: string = env2.ciphertext;
    env2.ciphertext = ct.slice(0, 10) + (ct[10] === 'A' ? 'B' : 'A') + ct.slice(11);
    await expect(
      decryptBackup(parseBackupEnvelope(JSON.stringify(env2)), BACKUP_PASSWORD),
    ).rejects.toBeInstanceOf(WrongBackupPasswordError);
  });

  it('arquivo que não é backup ou com formato futuro é recusado', () => {
    expect(() => parseBackupEnvelope('não é json')).toThrow(BackupFormatError);
    expect(() => parseBackupEnvelope('{"format":"outro"}')).toThrow(BackupFormatError);
    expect(() => parseBackupEnvelope('{"format":"armovig-backup","formatVersion":99}')).toThrow(
      BackupFormatError,
    );
  });

  it('exige senha de backup forte', async () => {
    const db = createTestDb();
    await setupInstalled(db);
    await expect(createBackup(db, 'curta', opts)).rejects.toThrow();
  });

  it('backup de schema mais novo que o app é recusado', async () => {
    const { backup } = await installedWithBackup();
    const env = parseBackupEnvelope(backup.content);
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    expect(() => planRestore(env.header, { ...payload, schemaVersion: 99 })).toThrow(
      BackupTooNewError,
    );
  });

  it('backup sem chaveiro válido é recusado', async () => {
    const { backup } = await installedWithBackup();
    const env = parseBackupEnvelope(backup.content);
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    expect(() =>
      planRestore(env.header, { ...payload, tables: { ...payload.tables, keyring: [] } }),
    ).toThrow(BackupIntegrityError);
  });

  it('acusa cadeia de auditoria divergente dentro do backup', async () => {
    const { backup } = await installedWithBackup();
    const env = parseBackupEnvelope(backup.content);
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    const audit = payload.tables.auditLog!.map((r) => ({ ...r, actor: 'adulterado' }));
    const plan = planRestore(env.header, {
      ...payload,
      tables: { ...payload.tables, auditLog: audit },
    });
    expect(plan.auditChain.ok).toBe(false);
  });

  it('backup de versão anterior é convertido pelas mesmas migrações antes de restaurar', async () => {
    const { backup } = await installedWithBackup();
    const env = parseBackupEnvelope(backup.content);
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    const futureSchemas = {
      ...CURRENT_ROW_SCHEMAS,
      admin: z.object({ id: z.literal('admin'), role: z.literal('owner') }).loose(),
      notes: z.object({ id: z.string() }).strict(),
    };
    const future: MigrationStep[] = [
      ...MIGRATIONS,
      {
        version: 2,
        description: 'teste: adiciona tabela e campo',
        destructive: false,
        stores: { notes: 'id' },
        transforms: { admin: (row) => ({ ...row, role: 'owner' }) },
      },
    ];
    const plan = planRestore(env.header, payload, {
      migrations: future,
      rowSchemas: futureSchemas,
    });
    expect(plan.migratedFromVersion).toBe(1);
    expect(plan.targetVersion).toBe(2);
    expect(plan.tables.notes).toEqual([]);
    expect(plan.tables.admin![0]).toMatchObject({ role: 'owner' });
  });
});
