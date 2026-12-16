import Dexie, { type EntityTable, type Table } from 'dexie';
import { MIGRATIONS, type MigrationStep, pendingMigrations, latestVersion } from './migrations';
import type {
  AdminRecord,
  AuditRecord,
  BackupLogRecord,
  KeyringRecord,
  MetaRecord,
} from './records';

export const DB_NAME = 'armovig-erp';

/**
 * Banco local único do ERP. Somente a camada de infraestrutura (repositórios e
 * serviços) importa este módulo; a UI acessa dados por serviços (Blueprint §14).
 */
export class ArmovigDB extends Dexie {
  meta!: EntityTable<MetaRecord, 'key'>;
  keyring!: EntityTable<KeyringRecord, 'id'>;
  admin!: EntityTable<AdminRecord, 'id'>;
  auditLog!: Table<AuditRecord, number>;
  backupLog!: EntityTable<BackupLogRecord, 'id'>;

  readonly migrations: readonly MigrationStep[];

  constructor(name: string = DB_NAME, migrations: readonly MigrationStep[] = MIGRATIONS) {
    super(name);
    this.migrations = migrations;
    for (const step of [...migrations].sort((a, b) => a.version - b.version)) {
      const version = this.version(step.version).stores(step.stores);
      const transforms = step.transforms;
      if (transforms) {
        version.upgrade(async (tx) => {
          for (const [table, transform] of Object.entries(transforms)) {
            await tx
              .table(table)
              .toCollection()
              .modify((row: Record<string, unknown>, ctx: { value: unknown }) => {
                const next = transform(row);
                if (next === null) delete (ctx as { value?: unknown }).value;
                else ctx.value = next;
              });
          }
        });
      }
    }
  }

  /** Tabelas de dados de negócio/sistema incluídas no backup, em ordem estável. */
  dataTableNames(): string[] {
    return this.tables.map((t) => t.name).sort();
  }
}

export interface DatabaseInspection {
  exists: boolean;
  /** Versão do schema hoje gravada no dispositivo (null se o banco não existe). */
  storedVersion: number | null;
  targetVersion: number;
  pending: MigrationStep[];
  /** Há migração destrutiva pendente: exportar backup antes de atualizar. */
  requiresBackup: boolean;
  /** O banco foi criado por uma versão mais nova do app (ex.: retorno de versão). */
  newerThanApp: boolean;
}

/**
 * Inspeciona o banco sem aplicar migrações (abre em modo dinâmico, sem declarar versões).
 */
export async function inspectDatabase(
  name: string = DB_NAME,
  migrations: readonly MigrationStep[] = MIGRATIONS,
): Promise<DatabaseInspection> {
  const targetVersion = latestVersion(migrations);
  if (!(await Dexie.exists(name))) {
    return {
      exists: false,
      storedVersion: null,
      targetVersion,
      pending: pendingMigrations(migrations, 0),
      requiresBackup: false,
      newerThanApp: false,
    };
  }
  const probe = new Dexie(name);
  try {
    await probe.open();
    const storedVersion = Math.round(probe.verno);
    const hasData = probe.tables.length > 0;
    const pending = pendingMigrations(migrations, storedVersion);
    return {
      exists: true,
      storedVersion,
      targetVersion,
      pending,
      requiresBackup: hasData && pending.some((m) => m.destructive),
      newerThanApp: storedVersion > targetVersion,
    };
  } finally {
    probe.close();
  }
}

/** Abre o banco em modo dinâmico (sem upgrade), para exportar backup antes de migração destrutiva. */
export async function openLegacyDatabase(name: string = DB_NAME): Promise<Dexie> {
  const legacy = new Dexie(name);
  await legacy.open();
  return legacy;
}
