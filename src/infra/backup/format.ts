import { z } from 'zod';

/**
 * Formato do arquivo de backup ARMOVIG, versão 1 (docs/SECURITY_BACKUP_CRYPTO.md).
 *
 * Envelope JSON em texto:
 *   { format, formatVersion, header, ciphertext }
 * - header: metadados NÃO sensíveis e parâmetros criptográficos, em claro.
 *   É autenticado como AAD do AES-GCM: qualquer alteração impede a decifragem.
 * - ciphertext: AES-256-GCM( gzip( JSON do payload ) ), em base64.
 * O payload contém todas as tabelas, contagens e o SHA-256 do conteúdo.
 */
export const BACKUP_FORMAT = 'armovig-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_FILE_EXTENSION = '.armovig-backup';

const base64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/, 'base64 inválido');

export const backupHeaderSchema = z.object({
  createdAt: z.iso.datetime(),
  appVersion: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  installationId: z.string().nullable(),
  kdf: z.object({
    name: z.literal('PBKDF2'),
    hash: z.literal('SHA-256'),
    iterations: z.number().int().min(100_000),
    salt: base64,
  }),
  cipher: z.object({
    name: z.literal('AES-GCM'),
    keyLength: z.literal(256),
    tagLength: z.literal(128),
    iv: base64,
  }),
  compression: z.literal('gzip'),
});

export const backupEnvelopeSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  formatVersion: z.number().int().positive(),
  header: backupHeaderSchema,
  ciphertext: base64.min(1),
});

export type BackupHeader = z.infer<typeof backupHeaderSchema>;
export type BackupEnvelope = z.infer<typeof backupEnvelopeSchema>;

export const rowSchema = z.record(z.string(), z.unknown());
export type Row = z.infer<typeof rowSchema>;

export const backupPayloadSchema = z.object({
  schemaVersion: z.number().int().positive(),
  exportedAt: z.iso.datetime(),
  appVersion: z.string(),
  installationId: z.string().nullable(),
  counts: z.record(z.string(), z.number().int().nonnegative()),
  contentSha256: z.string().regex(/^[0-9a-f]{64}$/),
  tables: z.record(z.string(), z.array(rowSchema)),
});

export type BackupPayload = z.infer<typeof backupPayloadSchema>;

// Validação estrutural dos registros essenciais para recuperar o acesso.
const encryptedBlobSchema = z.object({ iv: base64, ct: base64 });
export const keyringRowSchema = z.object({
  id: z.literal('primary'),
  formatVersion: z.literal(1),
  passwordWrap: z.object({
    kdf: z.object({
      name: z.literal('PBKDF2'),
      hash: z.literal('SHA-256'),
      iterations: z.number().int().positive(),
      salt: base64,
    }),
    blob: encryptedBlobSchema,
  }),
  recoveryWrap: z.object({
    kdf: z.object({
      name: z.literal('HKDF'),
      hash: z.literal('SHA-256'),
      salt: base64,
      info: z.string(),
    }),
    blob: encryptedBlobSchema,
  }),
  createdAt: z.iso.datetime(),
  passwordChangedAt: z.iso.datetime(),
  recoveryKeyCreatedAt: z.iso.datetime(),
});

export const adminRowSchema = z.object({
  id: z.literal('admin'),
  displayName: z.string().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const auditRowSchema = z.object({
  seq: z.number().int().positive(),
  id: z.string(),
  at: z.iso.datetime(),
  actor: z.string(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string(),
  prevHash: z.string().regex(/^[0-9a-f]{64}$/),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});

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
