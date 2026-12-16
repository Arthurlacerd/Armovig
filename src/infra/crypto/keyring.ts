import { type Bytes, randomBytes, toBase64, utf8Encode, wipe } from '../../shared/bytes';
import { aesGcmDecrypt, aesGcmEncrypt, type EncryptedBlob } from './aes';
import {
  deriveKeyFromHighEntropySecret,
  deriveKeyFromPassword,
  PBKDF2_DEFAULT_ITERATIONS,
  type PasswordKdfParams,
  type RecoveryKdfParams,
  SALT_BYTES,
} from './kdf';

/**
 * Hierarquia de chaves (ver docs/SECURITY_DATA_AT_REST.md):
 *
 *   senha ──PBKDF2──► KEK-senha ─┐
 *                                ├─ protegem (AES-256-GCM) a Chave Mestra (MK, 256 bits aleatórios)
 *   chave de recuperação ─HKDF─► KEK-recuperação ─┘
 *
 *   MK ──HKDF──► chave de dados (AES-256-GCM, campos sensíveis)
 *   MK ──HKDF──► chave de índice cego (HMAC-SHA256, ex.: unicidade de CPF sem guardar CPF em claro)
 *
 * Trocar a senha ou usar a chave de recuperação só re-embrulha a MK: os dados não
 * são recifrados e nada se perde.
 */
export const MASTER_KEY_BYTES = 32;
const AAD_PASSWORD = 'armovig/keyring/v1/password-wrap';
const AAD_RECOVERY = 'armovig/keyring/v1/recovery-wrap';
const RECOVERY_INFO = 'armovig/keyring/v1/recovery-kek';
const DATA_KEY_INFO = 'armovig/data-key/v1';
const INDEX_KEY_INFO = 'armovig/blind-index-key/v1';

export interface KeyWrap<K> {
  kdf: K;
  blob: EncryptedBlob;
}

export interface KeyringMaterial {
  formatVersion: 1;
  passwordWrap: KeyWrap<PasswordKdfParams>;
  recoveryWrap: KeyWrap<RecoveryKdfParams>;
}

export interface SessionKeys {
  /** AES-256-GCM, não exportável. */
  dataKey: CryptoKey;
  /** HMAC-SHA256, não exportável. */
  indexKey: CryptoKey;
}

export interface KeyringOptions {
  pbkdf2Iterations?: number;
}

export function generateMasterKey(): Bytes {
  return randomBytes(MASTER_KEY_BYTES);
}

export async function wrapWithPassword(
  masterKey: Bytes,
  password: string,
  options: KeyringOptions = {},
): Promise<KeyWrap<PasswordKdfParams>> {
  const kdf: PasswordKdfParams = {
    name: 'PBKDF2',
    hash: 'SHA-256',
    iterations: options.pbkdf2Iterations ?? PBKDF2_DEFAULT_ITERATIONS,
    salt: toBase64(randomBytes(SALT_BYTES)),
  };
  const kek = await deriveKeyFromPassword(password, kdf);
  return { kdf, blob: await aesGcmEncrypt(kek, masterKey, AAD_PASSWORD) };
}

export async function wrapWithRecoveryKey(
  masterKey: Bytes,
  recoveryKey: Bytes,
): Promise<KeyWrap<RecoveryKdfParams>> {
  const kdf: RecoveryKdfParams = {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: toBase64(randomBytes(SALT_BYTES)),
    info: RECOVERY_INFO,
  };
  const kek = await deriveKeyFromHighEntropySecret(recoveryKey, kdf);
  return { kdf, blob: await aesGcmEncrypt(kek, masterKey, AAD_RECOVERY) };
}

/** Lança DecryptionError se a senha estiver incorreta. Quem chama deve limpar (wipe) o retorno. */
export async function unwrapWithPassword(
  material: KeyringMaterial,
  password: string,
): Promise<Bytes> {
  const kek = await deriveKeyFromPassword(password, material.passwordWrap.kdf);
  return aesGcmDecrypt(kek, material.passwordWrap.blob, AAD_PASSWORD);
}

/** Lança DecryptionError se a chave de recuperação estiver incorreta. */
export async function unwrapWithRecoveryKey(
  material: KeyringMaterial,
  recoveryKey: Bytes,
): Promise<Bytes> {
  const kek = await deriveKeyFromHighEntropySecret(recoveryKey, material.recoveryWrap.kdf);
  return aesGcmDecrypt(kek, material.recoveryWrap.blob, AAD_RECOVERY);
}

/** Deriva as chaves de sessão (não exportáveis) e apaga a MK do buffer recebido. */
export async function deriveSessionKeys(masterKey: Bytes): Promise<SessionKeys> {
  try {
    const base = await crypto.subtle.importKey('raw', masterKey, 'HKDF', false, ['deriveKey']);
    const salt = new Uint8Array(32);
    const dataKey = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: utf8Encode(DATA_KEY_INFO) },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
    const indexKey = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: utf8Encode(INDEX_KEY_INFO) },
      base,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign'],
    );
    return { dataKey, indexKey };
  } finally {
    wipe(masterKey);
  }
}
