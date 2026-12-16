import { z } from 'zod';
import { AES_GCM_IV_BYTES } from '../crypto/aes';
import {
  base64ByteLength,
  PBKDF2_MAX_ITERATIONS,
  PBKDF2_MIN_ITERATIONS,
  SALT_BYTES,
} from '../crypto/params';

/**
 * Formato do arquivo de backup ARMOVIG, versão 1 (docs/SECURITY_BACKUP_CRYPTO.md).
 *
 * Envelope JSON em texto:
 *   { format, formatVersion, header, ciphertext }
 * - header: metadados NÃO sensíveis e parâmetros criptográficos, em claro.
 *   É autenticado como AAD do AES-GCM: qualquer alteração impede a decifragem.
 * - ciphertext: AES-256-GCM( gzip( JSON do payload ) ), em base64.
 * O payload contém todas as tabelas, contagens, o SHA-256 do conteúdo e, desde a
 * 0.1.1, a âncora da auditoria.
 *
 * Desde a 0.1.1 (ADR 0008) todos os objetos são estritos (campo desconhecido =
 * arquivo recusado) e cada campo tem tamanho máximo.
 */
export const BACKUP_FORMAT = 'armovig-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_FILE_EXTENSION = '.armovig-backup';

/** Base64 canônico (com preenchimento), com tamanho máximo em caracteres. */
export const base64String = (maxChars: number) =>
  z
    .string()
    .max(maxChars)
    .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/, 'base64 inválido');

/** Base64 que decodifica para exatamente `bytes` bytes. */
export const base64Bytes = (bytes: number) =>
  z
    .string()
    .max(Math.ceil(bytes / 3) * 4)
    .refine((v) => base64ByteLength(v) === bytes, `deve conter ${bytes} bytes`);

export const APP_VERSION_PATTERN = /^[0-9A-Za-z.+-]{1,32}$/;
export const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);
const appVersionSchema = z.string().regex(APP_VERSION_PATTERN);
const schemaVersionSchema = z.number().int().positive().max(10_000);

export const backupHeaderSchema = z
  .object({
    createdAt: z.iso.datetime(),
    appVersion: appVersionSchema,
    schemaVersion: schemaVersionSchema,
    installationId: z.uuid().nullable(),
    kdf: z
      .object({
        name: z.literal('PBKDF2'),
        hash: z.literal('SHA-256'),
        iterations: z.number().int().min(PBKDF2_MIN_ITERATIONS).max(PBKDF2_MAX_ITERATIONS),
        salt: base64Bytes(SALT_BYTES),
      })
      .strict(),
    cipher: z
      .object({
        name: z.literal('AES-GCM'),
        keyLength: z.literal(256),
        tagLength: z.literal(128),
        iv: base64Bytes(AES_GCM_IV_BYTES),
      })
      .strict(),
    compression: z.literal('gzip'),
  })
  .strict();

/**
 * O ciphertext é validado à parte (tamanho e decodificação), sem expressão
 * regular sobre a string inteira, que pode ter dezenas de MiB.
 */
export const backupEnvelopeSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    formatVersion: z.literal(BACKUP_FORMAT_VERSION),
    header: backupHeaderSchema,
    ciphertext: z.string().min(1),
  })
  .strict();

export type BackupHeader = z.infer<typeof backupHeaderSchema>;
export type BackupEnvelope = z.infer<typeof backupEnvelopeSchema>;

export const rowSchema = z.record(z.string(), z.unknown());
export type Row = z.infer<typeof rowSchema>;

export const auditAnchorSchema = z
  .object({ seq: z.number().int().positive(), hash: sha256HexSchema })
  .strict();

export const backupPayloadSchema = z
  .object({
    schemaVersion: schemaVersionSchema,
    exportedAt: z.iso.datetime(),
    appVersion: appVersionSchema,
    installationId: z.uuid().nullable(),
    counts: z.record(z.string().max(64), z.number().int().nonnegative()),
    contentSha256: sha256HexSchema,
    tables: z.record(z.string().max(64), z.array(rowSchema)),
    /** Último registro da auditoria no momento do backup. Ausente em backups 0.1.0. */
    auditAnchor: auditAnchorSchema.nullable().optional(),
  })
  .strict();

export type BackupPayload = z.infer<typeof backupPayloadSchema>;

export class BackupFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupFormatError';
  }
}

export class WrongBackupPasswordError extends Error {
  constructor() {
    super('Não foi possível abrir o backup: senha incorreta ou arquivo alterado/corrompido.');
    this.name = 'WrongBackupPasswordError';
  }
}

export class BackupIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupIntegrityError';
  }
}

export class BackupTooNewError extends Error {
  constructor(backupVersion: number, appVersion: number) {
    super(
      `Este backup usa o schema ${backupVersion}, mais novo que o suportado por esta versão do app (${appVersion}). Atualize o app antes de restaurar.`,
    );
    this.name = 'BackupTooNewError';
  }
}
