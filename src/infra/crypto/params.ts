import { fromBase64 } from '../../shared/bytes';
import { AES_GCM_IV_BYTES, type EncryptedBlob } from './aes';

/**
 * Validação de TODOS os parâmetros criptográficos lidos de fora do código
 * (cabeçalho de backup, chaveiro gravado no IndexedDB ou vindo de um backup)
 * ANTES de qualquer derivação de chave ou decifragem.
 *
 * Motivo (revisão de homologação, achado 2): um arquivo pode declarar, por
 * exemplo, 2 bilhões de iterações PBKDF2 e travar o aplicativo antes mesmo de a
 * senha ser conferida.
 */
export const PBKDF2_MIN_ITERATIONS = 600_000;
export const PBKDF2_MAX_ITERATIONS = 10_000_000;
export const SALT_BYTES = 16;
export const GCM_TAG_BYTES = 16;

export interface KdfPolicy {
  minIterations: number;
  maxIterations: number;
}

/** Política de produção (aprovada pela Central de Comando: 600.000 a 10.000.000). */
export const PRODUCTION_KDF_POLICY: Readonly<KdfPolicy> = Object.freeze({
  minIterations: PBKDF2_MIN_ITERATIONS,
  maxIterations: PBKDF2_MAX_ITERATIONS,
});

export class CryptoParamsError extends Error {
  constructor(message: string) {
    super(`Parâmetros criptográficos inválidos: ${message}`);
    this.name = 'CryptoParamsError';
  }
}

/** Tamanho decodificado de um base64, ou null se inválido. Não aceita espaços nem caracteres fora do alfabeto. */
export function base64ByteLength(value: unknown): number | null {
  if (typeof value !== 'string' || value.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null;
  try {
    return fromBase64(value).length;
  } catch {
    return null;
  }
}

export function assertPbkdf2Params(
  params: unknown,
  policy: KdfPolicy = PRODUCTION_KDF_POLICY,
): void {
  const p = params as {
    name?: unknown;
    hash?: unknown;
    iterations?: unknown;
    salt?: unknown;
  } | null;
  if (!p || typeof p !== 'object') throw new CryptoParamsError('KDF ausente.');
  if (p.name !== 'PBKDF2' || p.hash !== 'SHA-256')
    throw new CryptoParamsError('KDF não suportada.');
  if (
    typeof p.iterations !== 'number' ||
    !Number.isSafeInteger(p.iterations) ||
    p.iterations < policy.minIterations ||
    p.iterations > policy.maxIterations
  ) {
    throw new CryptoParamsError(
      `iterações PBKDF2 fora do intervalo permitido (${policy.minIterations.toLocaleString('pt-BR')} a ${policy.maxIterations.toLocaleString('pt-BR')}).`,
    );
  }
  if (base64ByteLength(p.salt) !== SALT_BYTES)
    throw new CryptoParamsError('sal com tamanho inválido.');
}

export function assertHkdfParams(params: unknown, expectedInfo: string): void {
  const p = params as { name?: unknown; hash?: unknown; salt?: unknown; info?: unknown } | null;
  if (!p || typeof p !== 'object') throw new CryptoParamsError('KDF ausente.');
  if (p.name !== 'HKDF' || p.hash !== 'SHA-256') throw new CryptoParamsError('KDF não suportada.');
  if (base64ByteLength(p.salt) !== SALT_BYTES)
    throw new CryptoParamsError('sal com tamanho inválido.');
  if (p.info !== expectedInfo) throw new CryptoParamsError('contexto (info) HKDF inesperado.');
}

/**
 * Bloco AES-GCM: IV de 96 bits e texto cifrado com tag de 128 bits.
 * `plaintextBytes` exige tamanho exato (ex.: chave mestra de 32 bytes → 48 bytes cifrados).
 */
export function assertAesGcmBlob(
  blob: unknown,
  options: { plaintextBytes?: number } = {},
): asserts blob is EncryptedBlob {
  const b = blob as { iv?: unknown; ct?: unknown } | null;
  if (!b || typeof b !== 'object') throw new CryptoParamsError('bloco cifrado ausente.');
  if (base64ByteLength(b.iv) !== AES_GCM_IV_BYTES)
    throw new CryptoParamsError('IV com tamanho inválido.');
  const ct = base64ByteLength(b.ct);
  if (ct === null || ct < GCM_TAG_BYTES) throw new CryptoParamsError('texto cifrado inválido.');
  if (options.plaintextBytes !== undefined && ct !== options.plaintextBytes + GCM_TAG_BYTES) {
    throw new CryptoParamsError('texto cifrado com tamanho inesperado.');
  }
}
