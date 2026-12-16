import { type Bytes, fromBase64, utf8Encode } from '../../shared/bytes';
import { assertPbkdf2Params, type KdfPolicy, PRODUCTION_KDF_POLICY } from './params';

/**
 * Política de derivação de chave a partir de senha.
 * PBKDF2-HMAC-SHA256 com 600.000 iterações (recomendação OWASP para PBKDF2-SHA256).
 * Argon2id seria preferível, mas não existe na WebCrypto; ver ADR 0004.
 */
export const PBKDF2_DEFAULT_ITERATIONS = 600_000;
export { PBKDF2_MAX_ITERATIONS, PBKDF2_MIN_ITERATIONS, SALT_BYTES } from './params';

export interface PasswordKdfParams {
  name: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  salt: string; // base64
}

export interface RecoveryKdfParams {
  name: 'HKDF';
  hash: 'SHA-256';
  salt: string; // base64
  info: string;
}

export type KeyUsage = 'encrypt' | 'decrypt';

/** Normaliza a senha (NFC) para que a mesma senha digitada em teclados diferentes gere a mesma chave. */
export function normalizePassword(password: string): string {
  return password.normalize('NFC');
}

/**
 * Valida os parâmetros (iterações, sal) ANTES de derivar: nada vindo de fora
 * do código chega ao PBKDF2 sem passar pela política.
 */
export async function deriveKeyFromPassword(
  password: string,
  params: PasswordKdfParams,
  usages: KeyUsage[] = ['encrypt', 'decrypt'],
  policy: KdfPolicy = PRODUCTION_KDF_POLICY,
): Promise<CryptoKey> {
  assertPbkdf2Params(params, policy);
  const base = await crypto.subtle.importKey(
    'raw',
    utf8Encode(normalizePassword(password)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: fromBase64(params.salt),
      iterations: params.iterations,
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  );
}

/** Derivação para segredos de alta entropia (chave de recuperação): HKDF-SHA256 basta. */
export async function deriveKeyFromHighEntropySecret(
  secret: Bytes,
  params: RecoveryKdfParams,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: fromBase64(params.salt), info: utf8Encode(params.info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}
