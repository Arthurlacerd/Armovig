import { type Bytes, randomBytes } from '../../shared/bytes';

/**
 * Chave de recuperação: 160 bits aleatórios, exibidos em Base32 Crockford
 * em 8 grupos de 4 caracteres (ex.: 7K3M-...). Crockford evita confusão
 * entre I/1, L/1 e O/0 na digitação.
 */
export const RECOVERY_KEY_BYTES = 20;
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function generateRecoveryKey(): { display: string; bytes: Bytes } {
  const bytes = randomBytes(RECOVERY_KEY_BYTES);
  return { display: formatRecoveryKey(bytes), bytes };
}

export function formatRecoveryKey(bytes: Uint8Array): string {
  const encoded = base32Encode(bytes);
  return encoded.match(/.{1,4}/g)!.join('-');
}

/** Aceita minúsculas, espaços, hífens e as confusões I/L→1, O→0. Retorna null se inválida. */
export function parseRecoveryKey(input: string): Bytes | null {
  const cleaned = input
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  const expectedChars = Math.ceil((RECOVERY_KEY_BYTES * 8) / 5);
  if (cleaned.length !== expectedChars) return null;
  for (const ch of cleaned) if (!ALPHABET.includes(ch)) return null;
  return base32Decode(cleaned, RECOVERY_KEY_BYTES);
}

function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text: string, byteLength: number): Bytes {
  const out = new Uint8Array(byteLength);
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const ch of text) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      if (index < byteLength) out[index++] = (value >>> (bits - 8)) & 0xff;
      bits -= 8;
    }
  }
  return out;
}
