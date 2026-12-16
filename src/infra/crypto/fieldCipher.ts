import { toHex, utf8Decode, utf8Encode } from '../../shared/bytes';
import { aesGcmDecrypt, aesGcmEncrypt, type EncryptedBlob } from './aes';
import type { SessionKeys } from './keyring';

/**
 * Cifragem de campos sensíveis em repouso (aplicada pelos repositórios a partir
 * da Fase 2: CPF, RG, dados bancários/PIX, contato de emergência, anexos).
 *
 * O AAD amarra o valor cifrado à tabela, ao campo e ao registro: um valor
 * copiado para outro registro ou campo não decifra.
 */
export interface EncryptedField extends EncryptedBlob {
  v: 1;
}

export function fieldAad(table: string, field: string, recordId: string): string {
  return `armovig/field/v1/${table}/${field}/${recordId}`;
}

export async function encryptField(
  keys: SessionKeys,
  table: string,
  field: string,
  recordId: string,
  value: string,
): Promise<EncryptedField> {
  const blob = await aesGcmEncrypt(
    keys.dataKey,
    utf8Encode(value),
    fieldAad(table, field, recordId),
  );
  return { v: 1, ...blob };
}

export async function decryptField(
  keys: SessionKeys,
  table: string,
  field: string,
  recordId: string,
  encrypted: EncryptedField,
): Promise<string> {
  const pt = await aesGcmDecrypt(keys.dataKey, encrypted, fieldAad(table, field, recordId));
  return utf8Decode(pt);
}

/**
 * Índice cego: HMAC-SHA256 do valor normalizado. Permite buscar/garantir
 * unicidade (ex.: CPF único) sem armazenar o valor em claro.
 */
export async function blindIndex(
  keys: SessionKeys,
  purpose: string,
  normalizedValue: string,
): Promise<string> {
  const mac = await crypto.subtle.sign(
    'HMAC',
    keys.indexKey,
    utf8Encode(`${purpose}\u0000${normalizedValue}`),
  );
  return toHex(new Uint8Array(mac));
}
