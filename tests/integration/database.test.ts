import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import {
  createBackup,
  decryptBackup,
  parseBackupEnvelope,
} from '../../src/infra/backup/backupService';
import { ArmovigDB, inspectDatabase, openLegacyDatabase } from '../../src/infra/db/database';
import { MIGRATIONS, type MigrationStep, SCHEMA_VERSION } from '../../src/infra/db/migrations';
import { SettingsService } from '../../src/infra/settings/settingsService';
import { setupInstalled, TEST_BACKUP_ITERATIONS, uniqueDbName } from './helpers';

const v2: MigrationStep[] = [
  ...MIGRATIONS,
  {
    version: 2,
    description: 'teste: renomeia displayName→nome e cria tabela',
    destructive: true,
    stores: { notes: 'id' },
    transforms: {
      admin: (row) => {
        const { displayName, ...rest } = row;
        return { ...rest, nome: displayName };
      },
    },
  },
];

describe('IndexedDB e migrações', () => {
  it('cria o schema atual e o expõe nas tabelas', async () => {
    const db = new ArmovigDB(uniqueDbName());
    await db.open();
    expect(db.verno).toBe(SCHEMA_VERSION);
    expect(db.dataTableNames()).toEqual(['admin', 'auditLog', 'backupLog', 'keyring', 'meta']);
    db.close();
  });

  it('inspeciona banco inexistente, atual e desatualizado com migração destrutiva', async () => {
    const name = uniqueDbName();
    expect(await inspectDatabase(name)).toMatchObject({ exists: false, requiresBackup: false });

    const db = new ArmovigDB(name);
    await setupInstalled(db);
    db.close();

    expect(await inspectDatabase(name)).toMatchObject({
      exists: true,
      storedVersion: 1,
      pending: [],
      requiresBackup: false,
      newerThanApp: false,
    });
    const next = await inspectDatabase(name, v2);
    expect(next.pending.map((m) => m.version)).toEqual([2]);
    expect(next.requiresBackup).toBe(true);
  });

  it('com migração destrutiva pendente, exporta backup do banco antigo e então atualiza preservando dados', async () => {
    const name = uniqueDbName();
    const db = new ArmovigDB(name);
    await setupInstalled(db);
    db.close();

    // 1) backup obrigatório a partir do banco ainda na versão antiga (modo dinâmico)
    const legacy = await openLegacyDatabase(name);
    const backup = await createBackup(legacy, 'senha do backup 2026', {
      appVersion: 'x',
      pbkdf2Iterations: TEST_BACKUP_ITERATIONS,
    });
    legacy.close();
    const env = parseBackupEnvelope(backup.content);
    expect(env.header.schemaVersion).toBe(1);
    expect((await decryptBackup(env, 'senha do backup 2026')).tables.admin).toHaveLength(1);

    // 2) atualização: transformação aplicada, dados preservados
    const upgraded = new ArmovigDB(name, v2);
    await upgraded.open();
    expect(upgraded.verno).toBe(2);
    const admin = (await upgraded.table('admin').get('admin')) as Record<string, unknown>;
    expect(admin.nome).toBe('Gestor Teste');
    expect(admin.displayName).toBeUndefined();
    expect(await upgraded.table('keyring').count()).toBe(1);
    expect(await upgraded.table('notes').count()).toBe(0);
    upgraded.close();
  });

  it('detecta banco criado por versão mais nova do app', async () => {
    const name = uniqueDbName();
    const newer = new ArmovigDB(name, v2);
    await newer.open();
    newer.close();
    expect((await inspectDatabase(name)).newerThanApp).toBe(true);
    await Dexie.delete(name);
  });
});

describe('configurações', () => {
  it('lê padrões, valida limites e audita alterações', async () => {
    const db = new ArmovigDB(uniqueDbName());
    await setupInstalled(db);
    const settings = new SettingsService(db);
    expect(await settings.get()).toEqual({ inactivityLockMinutes: 10, backupReminderDays: 7 });
    await expect(settings.update('G', { inactivityLockMinutes: 0 })).rejects.toThrow();
    await settings.update('G', { inactivityLockMinutes: 5 });
    expect((await settings.get()).inactivityLockMinutes).toBe(5);
    const last = await db.auditLog.orderBy('seq').last();
    expect(last).toMatchObject({
      action: 'configuracoes.alteradas',
      before: { inactivityLockMinutes: 10 },
      after: { inactivityLockMinutes: 5 },
    });
    // sem mudança efetiva, nada é auditado
    const count = await db.auditLog.count();
    await settings.update('G', { inactivityLockMinutes: 5 });
    expect(await db.auditLog.count()).toBe(count);
  });
});
