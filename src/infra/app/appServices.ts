import { appendAudit, type AuditVerification, verifyAuditChain } from '../audit/auditLog';
import { AuthService } from '../auth/authService';
import { unwrapWithPassword } from '../crypto/keyring';
import {
  applyRestore,
  type BackupAuditCheck,
  compareAuditWithBackup,
  createBackup,
  type CreatedBackup,
  currentCounts,
  decryptBackup,
  planRestore,
  readBackupFile,
  recordBackupExport,
  type RestorePlan,
} from '../backup/backupService';
import type { BackupEnvelope } from '../backup/format';
import {
  ArmovigDB,
  DB_NAME,
  type DatabaseInspection,
  inspectDatabase,
  openLegacyDatabase,
} from '../db/database';
import { MIGRATIONS, SCHEMA_VERSION } from '../db/migrations';
import type { AuditRecord, BackupLogRecord } from '../db/records';
import { SettingsService } from '../settings/settingsService';
import {
  getStorageStatus,
  requestPersistentStorage,
  type StorageStatus,
} from '../storage/storageService';
import { SYSTEM_ACTOR } from '../audit/auditLog';

/**
 * Raiz de composição: o único ponto que conhece o banco. A interface recebe
 * apenas estes serviços (Blueprint §14 — UI não acessa IndexedDB diretamente).
 */
export interface AppServices {
  appVersion: string;
  schemaVersion: number;
  auth: AuthService;
  settings: SettingsService;
  backup: {
    exportBackup(actor: string, password: string): Promise<CreatedBackup>;
    /** Lê o arquivo conferindo o tamanho antes de carregá-lo (limites da ADR 0008). */
    readFile(file: Blob): Promise<BackupEnvelope>;
    open(envelope: BackupEnvelope, password: string): Promise<RestorePlan>;
    currentCounts(): Promise<Record<string, number>>;
    restore(plan: RestorePlan, actor: string, fileName: string): Promise<void>;
    history(): Promise<BackupLogRecord[]>;
    lastExportAt(): Promise<string | undefined>;
  };
  audit: {
    list(offset: number, limit: number): Promise<{ total: number; items: AuditRecord[] }>;
    verify(): Promise<AuditVerification>;
    /** Conferência externa: compara a trilha local com a âncora de um backup. */
    verifyAgainstBackup(envelope: BackupEnvelope, password: string): Promise<BackupAuditCheck>;
  };
  storage: {
    status(): Promise<StorageStatus>;
    requestPersistence(): Promise<boolean | null>;
  };
  onExternalVersionChange(handler: () => void): void;
  close(): void;
}

export interface ServiceOptions {
  appVersion: string;
  dbName?: string;
}

export async function inspectLocalDatabase(dbName: string = DB_NAME): Promise<DatabaseInspection> {
  return inspectDatabase(dbName, MIGRATIONS);
}

/**
 * Exporta backup do banco ANTES de uma migração destrutiva. O banco é aberto em
 * modo dinâmico (sem upgrade) e a senha do administrador é conferida contra o
 * chaveiro existente antes da exportação.
 */
export async function exportLegacyBackup(
  adminPassword: string,
  backupPassword: string,
  options: ServiceOptions,
): Promise<CreatedBackup> {
  const legacy = await openLegacyDatabase(options.dbName ?? DB_NAME);
  try {
    const keyring = await legacy.table('keyring').get('primary');
    if (keyring) {
      const mk = await unwrapWithPassword(keyring, adminPassword);
      mk.fill(0);
    }
    return await createBackup(legacy, backupPassword, { appVersion: options.appVersion });
  } finally {
    legacy.close();
  }
}

export async function createAppServices(options: ServiceOptions): Promise<AppServices> {
  const db = new ArmovigDB(options.dbName ?? DB_NAME);
  const inspection = await inspectDatabase(db.name, MIGRATIONS);
  await db.open();
  if (inspection.exists && inspection.storedVersion !== null && inspection.pending.length > 0) {
    await db.transaction('rw', db.auditLog, () =>
      appendAudit(db.auditLog, {
        actor: SYSTEM_ACTOR,
        action: 'schema.migrado',
        entity: 'banco',
        entityId: db.name,
        before: { versao: inspection.storedVersion },
        after: { versao: SCHEMA_VERSION, migracoes: inspection.pending.map((m) => m.description) },
      }),
    );
  }

  const auth = new AuthService(db, { appVersion: options.appVersion });
  const settings = new SettingsService(db);

  return {
    appVersion: options.appVersion,
    schemaVersion: SCHEMA_VERSION,
    auth,
    settings,
    backup: {
      async exportBackup(actor, password) {
        const backup = await createBackup(db, password, { appVersion: options.appVersion });
        await recordBackupExport(db, actor, backup, options.appVersion);
        return backup;
      },
      readFile: (file) => readBackupFile(file),
      async open(envelope, password) {
        const payload = await decryptBackup(envelope, password);
        return planRestore(envelope.header, payload, { migrations: MIGRATIONS });
      },
      currentCounts: () => currentCounts(db),
      restore: (plan, actor, fileName) =>
        applyRestore(db, plan, { actor, fileName, appVersion: options.appVersion }),
      history: () => db.backupLog.orderBy('at').reverse().toArray(),
      async lastExportAt() {
        const exports = await db.backupLog.where('kind').equals('export').sortBy('at');
        return exports.at(-1)?.at;
      },
    },
    audit: {
      async list(offset, limit) {
        const total = await db.auditLog.count();
        const items = await db.auditLog
          .orderBy('seq')
          .reverse()
          .offset(offset)
          .limit(limit)
          .toArray();
        return { total, items };
      },
      verify: () => verifyAuditChain(db.auditLog),
      verifyAgainstBackup: (envelope, password) => compareAuditWithBackup(db, envelope, password),
    },
    storage: {
      status: getStorageStatus,
      requestPersistence: requestPersistentStorage,
    },
    onExternalVersionChange(handler) {
      db.on('versionchange', () => {
        db.close();
        handler();
        return false;
      });
    },
    close: () => db.close(),
  };
}
