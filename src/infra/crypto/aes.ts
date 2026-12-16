import { type Bytes, fromBase64, randomBytes, toBase64, utf8Encode } from '../../shared/bytes';

/** Resultado de AES-256-GCM: IV de 96 bits e texto cifrado com tag de 128 bits. */
export interface EncryptedBlob {
  iv: string; // base64
  ct: string; // base64 (inclui a tag GCM)
}

export const AES_GCM_IV_BYTES = 12;

export async function aesGcmEncrypt(
  key: CryptoKey,
  plaintext: Bytes,
  aad: string,
): Promise<EncryptedBlob> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8Encode(aad), tagLength: 128 },
    key,
    plaintext,
  );
  return { iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) };
}

/** Lança DecryptionError se a chave estiver errada ou o conteúdo/AAD tiver sido alterado. */
export async function aesGcmDecrypt(
  key: CryptoKey,
  blob: EncryptedBlob,
  aad: string,
): Promise<Bytes> {
  try {
    const pt = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromBase64(blob.iv),
        additionalData: utf8Encode(aad),
        tagLength: 128,
      },
      key,
      fromBase64(blob.ct),
    );
    return new Uint8Array(pt);
  } catch {
    throw new DecryptionError();
  }
}

export class DecryptionError extends Error {
  constructor() {
    super('Falha na decifragem: chave incorreta ou dados alterados.');
    this.name = 'DecryptionError';
  }
}
