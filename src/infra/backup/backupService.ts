import type Dexie from 'dexie';
import { uuidv7 } from '../../domain/ids';
import { type Clock, nowIso, systemClock } from '../../domain/time';
import {
  type Bytes,
  fromBase64,
  randomBytes,
  toBase64,
  toHex,
  utf8Decode,
  utf8Encode,
} from '../../shared/bytes';
import { canonicalJson } from '../../shared/canonicalJson';
import { appendAudit, type AuditVerification, verifyAuditEntries } from '../audit/auditLog';
import { AES_GCM_IV_BYTES } from '../crypto/aes';
import { deriveKeyFromPassword, PBKDF2_DEFAULT_ITERATIONS, SALT_BYTES } from '../crypto/kdf';
import type { ArmovigDB } from '../db/database';
import {
  type MigrationStep,
  MIGRATIONS,
  latestVersion,
  migrateTables,
  tablesAt,
} from '../db/migrations';
import type { AuditRecord, InstallationInfo } from '../db/records';
import { META_KEYS } from '../db/records';
import { validatePassword } from '../auth/passwordPolicy';
import { gunzip, gzip } from './compression';
import {
  adminRowSchema,
  auditRowSchema,
  BACKUP_FILE_EXTENSION,
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  type BackupEnvelope,
  backupEnvelopeSchema,
  BackupFormatError,
  type BackupHeader,
  BackupIntegrityError,
  type BackupPayload,
  backupPayloadSchema,
  BackupTooNewError,
  keyringRowSchema,
  type Row,
  WrongBackupPasswordError,
} from './format';

export interface BackupOptions {
  appVersion: string;
  pbkdf2Iterations?: number;
  clock?: Clock;
}

export interface CreatedBackup {
  fileName: string;
  content: string;
  createdAt: string;
  schemaVersion: number;
  contentSha256: string;
  counts: Record<string, number>;
}

function envelopeAad(envelope: Pick<BackupEnvelope, 'format' | 'formatVersion' | 'header'>): Bytes {
  return utf8Encode(
    canonicalJson({
      format: envelope.format,
      formatVersion: envelope.formatVersion,
      header: envelope.header,
    }),
  );
}

async function sha256HexAsync(text: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8Encode(text))));
}

export function backupFileName(createdAt: string): string {
  const stamp = createdAt.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `armovig-backup-${stamp}${BACKUP_FILE_EXTENSION}`;
}

// ------------------------------------------------------------------- exportação

/**
 * Lê TODAS as tabelas numa única transação de leitura (fotografia consistente),
 * comprime e cifra fora da transação. Funciona também com o banco aberto em modo
 * dinâmico (backup obrigatório antes de migração destrutiva).
 */
export async function createBackup(
  db: Dexie,
  password: string,
  options: BackupOptions,
): Promise<CreatedBackup> {
  validatePassword(password);
  const clock = options.clock ?? systemClock;
  const tableNames = db.tables.map((t) => t.name).sort();
  const tables: Record<string, Row[]> = {};
  await db.transaction('r', db.tables, async () => {
    for (const name of tableNames) tables[name] = (await db.table(name).toArray()) as Row[];
  });

  const installation = tables.meta?.find((r) => r.key === META_KEYS.installation)?.value as
    InstallationInfo | undefined;
  const createdAt = nowIso(clock);
  const schemaVersion = Math.round(db.verno);
  const counts = Object.fromEntries(tableNames.map((n) => [n, tables[n]!.length]));
  const contentSha256 = await sha256HexAsync(canonicalJson(tables));
  const payload: BackupPayload = {
    schemaVersion,
    exportedAt: createdAt,
    appVersion: options.appVersion,
    installationId: installation?.installationId ?? null,
    counts,
    contentSha256,
    tables,
  };

  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const header: BackupHeader = {
    createdAt,
    appVersion: options.appVersion,
    schemaVersion,
    installationId: payload.installationId,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: options.pbkdf2Iterations ?? PBKDF2_DEFAULT_ITERATIONS,
      salt: toBase64(salt),
    },
    cipher: { name: 'AES-GCM', keyLength: 256, tagLength: 128, iv: toBase64(iv) },
    compression: 'gzip',
  };
  const envelopeBase = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    header,
  } as const;
  const key = await deriveKeyFromPassword(password, header.kdf, ['encrypt']);
  const compressed = await gzip(utf8Encode(JSON.stringify(payload)));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: envelopeAad(envelopeBase), tagLength: 128 },
    key,
    compressed,
  );
  const envelope: BackupEnvelope = {
    ...envelopeBase,
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
  return {
    fileName: backupFileName(createdAt),
    content: JSON.stringify(envelope),
    createdAt,
    schemaVersion,
    contentSha256,
    counts,
  };
}

/** Registra a exportação no histórico de backups e na auditoria. */
export async function recordBackupExport(
  db: ArmovigDB,
  actor: string,
  backup: CreatedBackup,
  appVersion: string,
  clock?: Clock,
): Promise<void> {
  await db.transaction('rw', [db.backupLog, db.auditLog], async () => {
    await db.backupLog.add({
      id: uuidv7(),
      at: backup.createdAt,
      kind: 'export',
      fileName: backup.fileName,
      appVersion,
      schemaVersion: backup.schemaVersion,
      contentSha256: backup.contentSha256,
      counts: backup.counts,
    });
    await appendAudit(
      db.auditLog,
      {
        actor,
        action: 'backup.exportado',
        entity: 'backup',
        entityId: backup.fileName,
        after: {
          arquivo: backup.fileName,
          sha256Conteudo: backup.contentSha256,
          registros: backup.counts,
        },
      },
      clock,
    );
  });
}

// ------------------------------------------------------------------- leitura e validação

export function parseBackupEnvelope(content: string): BackupEnvelope {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new BackupFormatError('O arquivo não é um backup ARMOVIG válido (JSON ilegível).');
  }
  const probe = json as { format?: unknown; formatVersion?: unknown };
  if (probe?.format !== BACKUP_FORMAT) {
    throw new BackupFormatError('O arquivo não é um backup ARMOVIG.');
  }
  if (typeof probe.formatVersion === 'number' && probe.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new BackupFormatError(
      'Formato de backup mais novo que esta versão do app. Atualize o app.',
    );
  }
  const parsed = backupEnvelopeSchema.safeParse(json);
  if (!parsed.success) throw new BackupFormatError('Estrutura do backup inválida ou incompleta.');
  return parsed.data;
}

/** Decifra e valida integridade (GCM + SHA-256 do conteúdo + esquema). */
export async function decryptBackup(
  envelope: BackupEnvelope,
  password: string,
): Promise<BackupPayload> {
  const key = await deriveKeyFromPassword(password, envelope.header.kdf, ['decrypt']);
  let compressed: Bytes;
  try {
    compressed = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: fromBase64(envelope.header.cipher.iv),
          additionalData: envelopeAad(envelope),
          tagLength: 128,
        },
        key,
        fromBase64(envelope.ciphertext),
      ),
    );
  } catch {
    throw new WrongBackupPasswordError();
  }
  let payloadJson: unknown;
  try {
    payloadJson = JSON.parse(utf8Decode(await gunzip(compressed)));
  } catch {
    throw new BackupIntegrityError('Conteúdo do backup ilegível após decifragem.');
  }
  const parsed = backupPayloadSchema.safeParse(payloadJson);
  if (!parsed.success) throw new BackupIntegrityError('Conteúdo do backup com estrutura inválida.');
  const payload = parsed.data;
  if ((await sha256HexAsync(canonicalJson(payload.tables))) !== payload.contentSha256) {
    throw new BackupIntegrityError('Verificação SHA-256 do conteúdo falhou.');
  }
  if (payload.schemaVersion !== envelope.header.schemaVersion) {
    throw new BackupIntegrityError('Versão de schema do conteúdo diverge do cabeçalho.');
  }
  for (const [name, rows] of Object.entries(payload.tables)) {
    if (payload.counts[name] !== rows.length) {
      throw new BackupIntegrityError(`Contagem de registros divergente na tabela "${name}".`);
    }
  }
  return payload;
}

export interface RestorePlan {
  header: BackupHeader;
  tables: Record<string, Row[]>;
  backupCounts: Record<string, number>;
  adminName: string;
  auditChain: AuditVerification;
  migratedFromVersion: number;
  targetVersion: number;
  contentSha256: string;
}

/**
 * Prepara a restauração: converte backups de versões anteriores com as mesmas
 * migrações do banco, recusa backups mais novos e valida os registros essenciais.
 */
export function planRestore(
  header: BackupHeader,
  payload: BackupPayload,
  migrations: readonly MigrationStep[] = MIGRATIONS,
): RestorePlan {
  const targetVersion = latestVersion(migrations);
  if (payload.schemaVersion > targetVersion)
    throw new BackupTooNewError(payload.schemaVersion, targetVersion);

  const expectedAtBackup = tablesAt(migrations, payload.schemaVersion);
  const unknown = Object.keys(payload.tables).filter((t) => !expectedAtBackup.includes(t));
  if (unknown.length > 0) {
    throw new BackupIntegrityError(`Tabelas desconhecidas no backup: ${unknown.join(', ')}.`);
  }
  const tables = migrateTables(migrations, payload.schemaVersion, payload.tables);

  const keyrings = tables.keyring ?? [];
  if (keyrings.length !== 1 || !keyringRowSchema.safeParse(keyrings[0]).success) {
    throw new BackupIntegrityError('O backup não contém o chaveiro de acesso válido.');
  }
  const admins = tables.admin ?? [];
  const admin = adminRowSchema.safeParse(admins[0]);
  if (admins.length !== 1 || !admin.success) {
    throw new BackupIntegrityError('O backup não contém o administrador válido.');
  }
  const audit = (tables.auditLog ?? []) as unknown as AuditRecord[];
  for (const row of audit) {
    if (!auditRowSchema.safeParse(row).success)
      throw new BackupIntegrityError('Entrada de auditoria inválida.');
  }
  const ordered = [...audit].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  return {
    header,
    tables,
    backupCounts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
    adminName: admin.data.displayName,
    auditChain: verifyAuditEntries(ordered),
    migratedFromVersion: payload.schemaVersion,
    targetVersion,
    contentSha256: payload.contentSha256,
  };
}

export async function currentCounts(db: ArmovigDB): Promise<Record<string, number>> {
  const entries = await Promise.all(db.tables.map(async (t) => [t.name, await t.count()] as const));
  return Object.fromEntries(entries);
}

/**
 * Substitui TODO o conteúdo do banco pelo do backup, numa única transação: ou tudo
 * é restaurado, ou nada muda. A restauração é registrada na auditoria (que passa a
 * continuar a cadeia do backup) e no histórico de backups.
 */
export async function applyRestore(
  db: ArmovigDB,
  plan: RestorePlan,
  context: { actor: string; fileName: string; appVersion: string; clock?: Clock },
): Promise<void> {
  const clock = context.clock ?? systemClock;
  const before = await currentCounts(db);
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear();
    for (const [name, rows] of Object.entries(plan.tables)) {
      if (rows.length > 0) await db.table(name).bulkAdd(rows);
    }
    const restoredAt = nowIso(clock);
    await db.backupLog.add({
      id: uuidv7(),
      at: restoredAt,
      kind: 'restore',
      fileName: context.fileName,
      appVersion: context.appVersion,
      schemaVersion: plan.targetVersion,
      contentSha256: plan.contentSha256,
      counts: plan.backupCounts,
    });
    await appendAudit(
      db.auditLog,
      {
        actor: context.actor,
        action: 'backup.restaurado',
        entity: 'backup',
        entityId: context.fileName,
        before: { registros: before },
        after: {
          registros: plan.backupCounts,
          backupCriadoEm: plan.header.createdAt,
          versaoAppDoBackup: plan.header.appVersion,
          schemaDoBackup: plan.migratedFromVersion,
          cadeiaAuditoriaDoBackup: plan.auditChain.ok ? 'íntegra' : 'com divergência',
        },
        justification: 'Restauração confirmada pelo usuário.',
      },
      clock,
    );
  });
}
