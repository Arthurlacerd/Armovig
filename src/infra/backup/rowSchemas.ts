import { z } from 'zod';
import { assertKeyringMaterial } from '../crypto/keyring';
import { CryptoParamsError } from '../crypto/params';
import { ADMIN_NAME_MAX_LENGTH, META_KEYS } from '../db/records';
import { JUSTIFICATION_MAX_LENGTH } from '../audit/sanitize';
import { settingsSchema } from '../settings/schema';
import { APP_VERSION_PATTERN, base64String, sha256HexSchema } from './format';

/**
 * Esquemas estritos dos registros de cada tabela na versão ATUAL do schema
 * (revisão de homologação, achado 5 — ADR 0008). A restauração valida cada
 * registro, já convertido pelas migrações, contra estes esquemas. Tabela sem
 * esquema = backup recusado (falha fechada): toda migração que criar tabela
 * precisa acrescentar o seu esquema aqui (há teste que garante isso).
 */
const isoDate = z.iso.datetime();
const shortText = (max: number) => z.string().min(1).max(max);

const installationValue = z
  .object({
    installationId: z.uuid(),
    createdAt: isoDate,
    createdWithAppVersion: shortText(64),
  })
  .strict();

const loginThrottleValue = z
  .object({
    consecutiveFailures: z.number().int().nonnegative().max(1_000_000),
    lockedUntil: isoDate.optional(),
  })
  .strict();

const metaRow = z.discriminatedUnion('key', [
  z
    .object({
      key: z.literal(META_KEYS.installation),
      value: installationValue,
      updatedAt: isoDate,
    })
    .strict(),
  z
    .object({ key: z.literal(META_KEYS.settings), value: settingsSchema, updatedAt: isoDate })
    .strict(),
  z
    .object({
      key: z.literal(META_KEYS.loginThrottle),
      value: loginThrottleValue,
      updatedAt: isoDate,
    })
    .strict(),
]);

const encryptedBlob = z.object({ iv: base64String(16), ct: base64String(128) }).strict();

const keyringRow = z
  .object({
    id: z.literal('primary'),
    formatVersion: z.literal(1),
    passwordWrap: z
      .object({
        kdf: z
          .object({
            name: z.literal('PBKDF2'),
            hash: z.literal('SHA-256'),
            iterations: z.number().int(),
            salt: base64String(24),
          })
          .strict(),
        blob: encryptedBlob,
      })
      .strict(),
    recoveryWrap: z
      .object({
        kdf: z
          .object({
            name: z.literal('HKDF'),
            hash: z.literal('SHA-256'),
            salt: base64String(24),
            info: shortText(128),
          })
          .strict(),
        blob: encryptedBlob,
      })
      .strict(),
    createdAt: isoDate,
    passwordChangedAt: isoDate,
    recoveryKeyCreatedAt: isoDate,
  })
  .strict()
  .superRefine((row, ctx) => {
    // Mesmas regras do login: iterações 600.000–10.000.000, sal 16 B, IV 12 B,
    // blocos de 48 B, contexto HKDF exato.
    try {
      assertKeyringMaterial(row);
    } catch (error) {
      if (!(error instanceof CryptoParamsError)) throw error;
      ctx.addIssue({ code: 'custom', message: error.message });
    }
  });

const adminRow = z
  .object({
    id: z.literal('admin'),
    displayName: shortText(ADMIN_NAME_MAX_LENGTH),
    createdAt: isoDate,
    updatedAt: isoDate,
    lastLoginAt: isoDate.optional(),
  })
  .strict();

const auditRow = z
  .object({
    seq: z.number().int().positive(),
    hashVersion: z.literal(2).optional(),
    id: z.uuid(),
    at: isoDate,
    actor: shortText(200),
    action: z.string().regex(/^[a-z0-9_.-]{1,100}$/),
    entity: shortText(100),
    entityId: shortText(300),
    before: z.unknown().optional(),
    after: z.unknown().optional(),
    // v1 (0.1.0) não limitava; o limite de 500 vale para v2 (abaixo).
    justification: z
      .string()
      .max(4 * JUSTIFICATION_MAX_LENGTH)
      .optional(),
    justificationRedacted: z.literal(true).optional(),
    prevHash: sha256HexSchema,
    hash: sha256HexSchema,
  })
  .strict()
  .superRefine((row, ctx) => {
    if (row.hashVersion === 2 && row.justification !== undefined) {
      if (Array.from(row.justification).length > JUSTIFICATION_MAX_LENGTH) {
        ctx.addIssue({ code: 'custom', message: 'justificativa acima do limite.' });
      }
    }
    if (row.hashVersion === undefined && row.justificationRedacted !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'campo v2 em entrada v1.' });
    }
  });

const backupLogRow = z
  .object({
    id: z.uuid(),
    at: isoDate,
    kind: z.enum(['export', 'restore']),
    fileName: shortText(255),
    appVersion: z.string().regex(APP_VERSION_PATTERN),
    schemaVersion: z.number().int().positive(),
    contentSha256: sha256HexSchema,
    counts: z.record(z.string().max(64), z.number().int().nonnegative()),
  })
  .strict();

export type RowSchemas = Readonly<Record<string, z.ZodType>>;

/** Esquemas da versão atual (SCHEMA_VERSION). */
export const CURRENT_ROW_SCHEMAS: RowSchemas = Object.freeze({
  meta: metaRow,
  keyring: keyringRow,
  admin: adminRow,
  auditLog: auditRow,
  backupLog: backupLogRow,
});
