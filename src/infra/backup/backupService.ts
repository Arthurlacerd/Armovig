import type Dexie from 'dexie';
import { uuidv7 } from '../../domain/ids';
import { type Clock, nowIso, systemClock } from '../../domain/time';
import {
  type Bytes,
  fromBase64,
  randomBytes,
  toBase64,
  toHex,
  utf8ByteLength,
  utf8Decode,
  utf8Encode,
} from '../../shared/bytes';
import { canonicalJson } from '../../shared/canonicalJson';
import {
  type AnchorComparison,
  type AuditAnchor,
  appendAudit,
  type AuditVerification,
  compareWithAnchor,
  unverifiable,
  verifyAuditEntries,
} from '../audit/auditLog';
import { AES_GCM_IV_BYTES } from '../crypto/aes';
import { deriveKeyFromPassword, PBKDF2_DEFAULT_ITERATIONS, SALT_BYTES } from '../crypto/kdf';
import { assertPbkdf2Params, CryptoParamsError, GCM_TAG_BYTES } from '../crypto/params';
import type { ArmovigDB } from '../db/database';
import {
  type MigrationStep,
  MIGRATIONS,
  latestVersion,
  migrateTables,
  storeSpecsAt,
  tablesAt,
  uniqueKeyPaths,
} from '../db/migrations';
import type { AuditRecord, InstallationInfo } from '../db/records';
import { META_KEYS } from '../db/records';
import { validatePassword } from '../auth/passwordPolicy';
import { gunzip, gzip } from './compression';
import {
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
  type Row,
  WrongBackupPasswordError,
} from './format';
import {
  assertJsonLimits,
  BACKUP_LIMITS,
  BackupLimitError,
  type BackupLimits,
  formatMiB,
} from './limits';
import { CURRENT_ROW_SCHEMAS, type RowSchemas } from './rowSchemas';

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
    auditAnchor: anchorOf(tables.auditLog ?? []),
  };
  const content = await sealBackup(payload, password, options);
  return {
    fileName: backupFileName(createdAt),
    content,
    createdAt,
    schemaVersion,
    contentSha256,
    counts,
  };
}

/** Último registro (maior seq) de uma lista de entradas de auditoria. */
function anchorOf(rows: readonly Row[]): AuditAnchor | null {
  let last: Row | undefined;
  for (const row of rows) if (!last || (row.seq as number) > (last.seq as number)) last = row;
  return last ? { seq: last.seq as number, hash: last.hash as string } : null;
}

/** Comprime e cifra um conteúdo já montado. Exportada para testes e ferramentas. */
export async function sealBackup(
  payload: BackupPayload,
  password: string,
  options: { pbkdf2Iterations?: number } = {},
): Promise<string> {
  const compressed = await gzip(utf8Encode(JSON.stringify(payload)));
  return sealCompressedContent(compressed, payload, password, options);
}

/**
 * Cifra bytes JÁ comprimidos com o cabeçalho derivado de `meta`. Uso interno e
 * em testes (por exemplo, para fabricar uma bomba de descompressão autêntica).
 */
export async function sealCompressedContent(
  compressed: Bytes,
  meta: Pick<BackupPayload, 'exportedAt' | 'appVersion' | 'schemaVersion' | 'installationId'>,
  password: string,
  options: { pbkdf2Iterations?: number } = {},
): Promise<string> {
  validatePassword(password);
  const header: BackupHeader = {
    createdAt: meta.exportedAt,
    appVersion: meta.appVersion,
    schemaVersion: meta.schemaVersion,
    installationId: meta.installationId,
    kdf: {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: options.pbkdf2Iterations ?? PBKDF2_DEFAULT_ITERATIONS,
      salt: toBase64(randomBytes(SALT_BYTES)),
    },
    cipher: {
      name: 'AES-GCM',
      keyLength: 256,
      tagLength: 128,
      iv: toBase64(randomBytes(AES_GCM_IV_BYTES)),
    },
    compression: 'gzip',
  };
  const envelopeBase = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    header,
  } as const;
  // Valida as próprias iterações (política de produção) antes de derivar.
  const key = await deriveKeyFromPassword(password, header.kdf, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: fromBase64(header.cipher.iv),
      additionalData: envelopeAad(envelopeBase),
      tagLength: 128,
    },
    key,
    compressed,
  );
  const envelope: BackupEnvelope = {
    ...envelopeBase,
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
  return JSON.stringify(envelope);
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

/**
 * Lê o arquivo escolhido pelo usuário conferindo o TAMANHO antes de carregá-lo
 * na memória (achado 3). Uso obrigatório pela interface.
 */
export async function readBackupFile(
  file: Blob,
  limits: BackupLimits = BACKUP_LIMITS,
): Promise<BackupEnvelope> {
  if (file.size > limits.maxFileBytes) {
    throw new BackupLimitError(
      `o arquivo tem mais de ${formatMiB(limits.maxFileBytes)}, acima do limite permitido.`,
    );
  }
  return parseBackupEnvelope(await file.text(), limits);
}

const CIPHERTEXT_ALPHABET = /^[A-Za-z0-9+/]*={0,2}$/;

/** Tamanho decodificado de um base64, sem decodificar. null se a forma for inválida. */
function base64DecodedLength(value: string): number | null {
  if (value.length % 4 !== 0 || !CIPHERTEXT_ALPHABET.test(value)) return null;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}

/**
 * true se o texto ocupa mais de `maxBytes` em UTF-8 (0.1.2). `content.length`
 * conta unidades UTF-16, não bytes: um caractere pode ocupar até 3 bytes por
 * unidade. Sem cópia: atalhos pelo comprimento e, só na faixa ambígua,
 * contagem com parada antecipada.
 */
function exceedsUtf8Bytes(content: string, maxBytes: number): boolean {
  // Cada unidade UTF-16 ocupa de 1 a 3 bytes em UTF-8 (pares de surrogates: 4 bytes por 2 unidades).
  if (content.length > maxBytes) return true;
  if (content.length * 3 <= maxBytes) return false;
  return utf8ByteLength(content, maxBytes) > maxBytes;
}

export function parseBackupEnvelope(
  content: string,
  limits: BackupLimits = BACKUP_LIMITS,
): BackupEnvelope {
  // Segunda barreira (a primeira é readBackupFile), medida em bytes UTF-8 reais.
  if (exceedsUtf8Bytes(content, limits.maxFileBytes)) {
    throw new BackupLimitError(`o arquivo tem mais de ${formatMiB(limits.maxFileBytes)}.`);
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new BackupFormatError('O arquivo não é um backup ARMOVIG válido (JSON ilegível).');
  }
  const probe = json as { format?: unknown; formatVersion?: unknown } | null;
  if (probe?.format !== BACKUP_FORMAT) {
    throw new BackupFormatError('O arquivo não é um backup ARMOVIG.');
  }
  if (typeof probe.formatVersion === 'number' && probe.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new BackupFormatError(
      'Formato de backup mais novo que esta versão do app. Atualize o app.',
    );
  }
  assertJsonLimits(json, { ...limits, maxStringLength: limits.maxFileBytes });
  const parsed = backupEnvelopeSchema.safeParse(json);
  if (!parsed.success) throw new BackupFormatError('Estrutura do backup inválida ou incompleta.');
  const ciphertextBytes = base64DecodedLength(parsed.data.ciphertext);
  if (ciphertextBytes === null || ciphertextBytes <= GCM_TAG_BYTES) {
    throw new BackupFormatError('Conteúdo cifrado do backup inválido.');
  }
  return parsed.data;
}

function countRows(json: unknown): number {
  const tables = (json as { tables?: unknown } | null)?.tables;
  if (!tables || typeof tables !== 'object') return 0;
  let total = 0;
  for (const rows of Object.values(tables)) if (Array.isArray(rows)) total += rows.length;
  return total;
}

/**
 * Decifra e valida integridade: parâmetros criptográficos (antes de derivar),
 * GCM, limites de descompressão e de estrutura, esquema, SHA-256 do conteúdo e
 * coerência entre cabeçalho, contagens e tabelas.
 */
export async function decryptBackup(
  envelope: BackupEnvelope,
  password: string,
  limits: BackupLimits = BACKUP_LIMITS,
): Promise<BackupPayload> {
  // 1. Parâmetros validados ANTES de qualquer derivação (achado 2).
  try {
    assertPbkdf2Params(envelope.header.kdf);
  } catch (error) {
    if (error instanceof CryptoParamsError) throw new BackupFormatError(error.message);
    throw error;
  }
  // Envelope montado fora do parser (caminho público): limita antes de decodificar.
  if (exceedsUtf8Bytes(envelope.ciphertext, limits.maxFileBytes)) {
    throw new BackupLimitError(`o conteúdo cifrado tem mais de ${formatMiB(limits.maxFileBytes)}.`);
  }
  let iv: Bytes;
  let ciphertext: Bytes;
  try {
    iv = fromBase64(envelope.header.cipher.iv);
    ciphertext = fromBase64(envelope.ciphertext);
  } catch {
    throw new BackupFormatError('Parâmetros criptográficos inválidos: base64 ilegível.');
  }
  if (iv.length !== AES_GCM_IV_BYTES) {
    throw new BackupFormatError('Parâmetros criptográficos inválidos: IV com tamanho inválido.');
  }
  if (ciphertext.length <= GCM_TAG_BYTES || ciphertext.length > limits.maxFileBytes) {
    throw new BackupFormatError('Conteúdo cifrado do backup inválido.');
  }

  // 2. Decifragem autenticada.
  const key = await deriveKeyFromPassword(password, envelope.header.kdf, ['decrypt']);
  let compressed: Bytes;
  try {
    compressed = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: envelopeAad(envelope), tagLength: 128 },
        key,
        ciphertext,
      ),
    );
  } catch {
    throw new WrongBackupPasswordError();
  }

  // 3. Descompressão com contador e análise com limites (achado 3).
  let payloadJson: unknown;
  try {
    const raw = await gunzip(compressed, {
      maxBytes: limits.maxDecompressedBytes,
      maxRatio: limits.maxCompressionRatio,
      ratioGraceBytes: limits.ratioGraceBytes,
    });
    payloadJson = JSON.parse(utf8Decode(raw));
  } catch (error) {
    if (error instanceof BackupLimitError) throw error;
    throw new BackupIntegrityError('Conteúdo do backup ilegível após decifragem.');
  }
  assertJsonLimits(payloadJson, limits);
  if (countRows(payloadJson) > limits.maxTotalRows) {
    throw new BackupLimitError(
      `mais de ${limits.maxTotalRows.toLocaleString('pt-BR')} registros no total.`,
    );
  }

  // 4. Esquema e integridade (achado 5).
  const parsed = backupPayloadSchema.safeParse(payloadJson);
  if (!parsed.success) throw new BackupIntegrityError('Conteúdo do backup com estrutura inválida.');
  const payload = parsed.data;
  if ((await sha256HexAsync(canonicalJson(payload.tables))) !== payload.contentSha256) {
    throw new BackupIntegrityError('Verificação SHA-256 do conteúdo falhou.');
  }
  const { header } = envelope;
  if (payload.schemaVersion !== header.schemaVersion) {
    throw new BackupIntegrityError('Versão de schema do conteúdo diverge do cabeçalho.');
  }
  if (payload.exportedAt !== header.createdAt) {
    throw new BackupIntegrityError('Data do conteúdo diverge do cabeçalho.');
  }
  if (payload.appVersion !== header.appVersion) {
    throw new BackupIntegrityError('Versão do app do conteúdo diverge do cabeçalho.');
  }
  if (payload.installationId !== header.installationId) {
    throw new BackupIntegrityError('Identificador da instalação diverge do cabeçalho.');
  }
  const tableNames = Object.keys(payload.tables).sort();
  const countNames = Object.keys(payload.counts).sort();
  if (canonicalJson(tableNames) !== canonicalJson(countNames)) {
    throw new BackupIntegrityError('As contagens não correspondem às tabelas do backup.');
  }
  for (const name of tableNames) {
    if (payload.counts[name] !== payload.tables[name]!.length) {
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
  /** Âncora gravada no backup (undefined em backups 0.1.0). */
  auditAnchor: AuditAnchor | null | undefined;
  migratedFromVersion: number;
  targetVersion: number;
  contentSha256: string;
}

export interface RestoreOptions {
  migrations?: readonly MigrationStep[];
  /** Esquemas dos registros na versão de destino. Padrão: versão atual. */
  rowSchemas?: RowSchemas;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return canonicalJson([...a].sort()) === canonicalJson([...b].sort());
}

function keyOf(row: Row, path: string | string[]): string {
  return canonicalJson(Array.isArray(path) ? path.map((p) => row[p]) : row[path]);
}

/**
 * Prepara a restauração: converte backups de versões anteriores com as mesmas
 * migrações do banco, recusa backups mais novos e valida INTEGRALMENTE o
 * conteúdo: conjunto exato de tabelas, cada registro contra o esquema estrito
 * da versão, unicidade das chaves, registros obrigatórios, coerência da
 * instalação e âncora da auditoria.
 */
export function planRestore(
  header: BackupHeader,
  payload: BackupPayload,
  options: RestoreOptions = {},
): RestorePlan {
  const migrations = options.migrations ?? MIGRATIONS;
  const rowSchemas = options.rowSchemas ?? CURRENT_ROW_SCHEMAS;
  const targetVersion = latestVersion(migrations);
  if (payload.schemaVersion > targetVersion)
    throw new BackupTooNewError(payload.schemaVersion, targetVersion);

  // Conjunto exato de tabelas da versão do backup.
  const expectedAtBackup = tablesAt(migrations, payload.schemaVersion);
  const present = Object.keys(payload.tables);
  const unknown = present.filter((t) => !expectedAtBackup.includes(t));
  if (unknown.length > 0) {
    throw new BackupIntegrityError(`Tabelas desconhecidas no backup: ${unknown.join(', ')}.`);
  }
  const missing = expectedAtBackup.filter((t) => !present.includes(t));
  if (missing.length > 0) {
    throw new BackupIntegrityError(`Tabelas ausentes no backup: ${missing.join(', ')}.`);
  }

  const tables = migrateTables(migrations, payload.schemaVersion, payload.tables);
  const specs = storeSpecsAt(migrations, targetVersion);
  if (!sameSet(Object.keys(tables), Object.keys(specs))) {
    throw new BackupIntegrityError('O conteúdo convertido não corresponde ao schema atual.');
  }

  for (const [name, rows] of Object.entries(tables)) {
    // Registros contra o esquema estrito (falha fechada se não houver esquema).
    const schema = rowSchemas[name];
    if (!schema) throw new BackupIntegrityError(`Sem regra de validação para a tabela "${name}".`);
    rows.forEach((row, index) => {
      if (!schema.safeParse(row).success) {
        throw new BackupIntegrityError(
          `Registro inválido na tabela "${name}" (posição ${index + 1}).`,
        );
      }
    });
    // Unicidade da chave primária e dos índices únicos.
    for (const path of uniqueKeyPaths(specs[name]!)) {
      const seen = new Set<string>();
      for (const row of rows) {
        const key = keyOf(row, path);
        if (seen.has(key)) {
          throw new BackupIntegrityError(`Chave duplicada na tabela "${name}".`);
        }
        seen.add(key);
      }
    }
  }

  // Registros obrigatórios e coerência da instalação.
  const meta = tables.meta ?? [];
  const installation = meta.find((r) => r.key === META_KEYS.installation)?.value as
    InstallationInfo | undefined;
  if (!installation || !meta.some((r) => r.key === META_KEYS.settings)) {
    throw new BackupIntegrityError('O backup não contém os dados da instalação.');
  }
  if (installation.installationId !== payload.installationId) {
    throw new BackupIntegrityError('Identificador da instalação diverge dos metadados do backup.');
  }
  if ((tables.keyring ?? []).length !== 1) {
    throw new BackupIntegrityError('O backup não contém o chaveiro de acesso válido.');
  }
  const admins = tables.admin ?? [];
  if (admins.length !== 1) {
    throw new BackupIntegrityError('O backup não contém o administrador válido.');
  }

  // Auditoria: cadeia e âncora (achado 1).
  const audit = [...((tables.auditLog ?? []) as unknown as AuditRecord[])].sort(
    (a, b) => a.seq - b.seq,
  );
  const auditChain = verifyAuditEntries(audit);
  if (payload.auditAnchor !== undefined) {
    const last = audit.at(-1);
    const head = last ? { seq: last.seq, hash: last.hash } : null;
    if (canonicalJson(head) !== canonicalJson(payload.auditAnchor)) {
      throw new BackupIntegrityError(
        'A trilha de auditoria do backup não termina no registro indicado pela âncora.',
      );
    }
  }

  return {
    header,
    tables,
    backupCounts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
    adminName: (admins[0] as { displayName: string }).displayName,
    auditChain,
    auditAnchor: payload.auditAnchor,
    migratedFromVersion: payload.schemaVersion,
    targetVersion,
    contentSha256: payload.contentSha256,
  };
}

/** De onde veio a referência usada na conferência. */
export type AnchorSource = 'ancora_do_backup' | 'ultimo_registro_do_backup_legado';

/**
 * Resultado geral da conferência (0.1.2):
 * - `cadeia_local_invalida`: a trilha local não se verifica (prevalece sobre o resto);
 * - `consistente` | `truncada` | `divergente`: comparação com evidência válida;
 * - `nao_verificavel`: o backup não oferece referência válida. NÃO é sucesso.
 */
export type BackupAuditStatus = AnchorComparison['status'] | 'cadeia_local_invalida';

export interface BackupAuditCheck {
  status: BackupAuditStatus;
  backupCreatedAt: string;
  /** true para backups 0.1.0 (sem o campo `auditAnchor`). */
  legacyBackup: boolean;
  /** Origem da referência; `null` quando não há referência utilizável. */
  anchorSource: AnchorSource | null;
  /** Registros de auditoria contidos no backup. */
  backupAuditEntries: number;
  /** Verificação da trilha local (integridade interna). */
  local: AuditVerification;
  /** Comparação da trilha local com a referência do backup. */
  comparison: AnchorComparison;
}

/**
 * Conferência externa (achado 1; estados explícitos na 0.1.2): compara a
 * trilha local com a âncora de um backup guardado fora do dispositivo.
 *
 * - Backup com âncora: a âncora precisa ser o último registro da cadeia
 *   contida no backup, e essa cadeia precisa se verificar.
 * - Backup 0.1.0 (sem âncora) com registros: usa o último registro da cadeia
 *   contida nele, desde que ela se verifique (o conteúdo é autenticado pelo GCM).
 * - Backup sem registros de auditoria (com ou sem âncora): `nao_verificavel`.
 */
export async function compareAuditWithBackup(
  db: ArmovigDB,
  envelope: BackupEnvelope,
  password: string,
): Promise<BackupAuditCheck> {
  const payload = await decryptBackup(envelope, password);
  const backupEntries = [...((payload.tables.auditLog ?? []) as unknown as AuditRecord[])].sort(
    (a, b) => a.seq - b.seq,
  );
  const localEntries = await db.auditLog.orderBy('seq').toArray();
  const local = verifyAuditEntries(localEntries);
  const legacyBackup = payload.auditAnchor === undefined;

  let comparison: AnchorComparison;
  let anchorSource: AnchorSource | null = null;
  const backupChain = verifyAuditEntries(backupEntries);
  if (backupEntries.length === 0) {
    // Âncora apontando para registros que o backup não contém = incoerente.
    comparison = payload.auditAnchor
      ? unverifiable('ancora_incoerente', localEntries, payload.auditAnchor)
      : unverifiable('backup_sem_registros', localEntries);
  } else if (!backupChain.ok) {
    comparison = unverifiable('cadeia_do_backup_invalida', localEntries, payload.auditAnchor);
  } else if (
    !legacyBackup &&
    canonicalJson(payload.auditAnchor) !== canonicalJson(backupChain.head)
  ) {
    comparison = unverifiable('ancora_incoerente', localEntries, payload.auditAnchor);
  } else {
    anchorSource = legacyBackup ? 'ultimo_registro_do_backup_legado' : 'ancora_do_backup';
    comparison = compareWithAnchor(localEntries, backupChain.head);
  }

  return {
    status: local.ok ? comparison.status : 'cadeia_local_invalida',
    backupCreatedAt: envelope.header.createdAt,
    legacyBackup,
    anchorSource,
    backupAuditEntries: backupEntries.length,
    local,
    comparison,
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
      // O estado de tentativas de login do backup não é restaurado: começa do zero.
      const toWrite =
        name === 'meta' ? rows.filter((r) => r.key !== META_KEYS.loginThrottle) : rows;
      if (toWrite.length > 0) await db.table(name).bulkAdd(toWrite);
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
