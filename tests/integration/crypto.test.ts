import { describe, expect, it } from 'vitest';
import { aesGcmDecrypt, aesGcmEncrypt, DecryptionError } from '../../src/infra/crypto/aes';
import { blindIndex, decryptField, encryptField } from '../../src/infra/crypto/fieldCipher';
import {
  deriveSessionKeys,
  generateMasterKey,
  type KeyringMaterial,
  unwrapWithPassword,
  unwrapWithRecoveryKey,
  wrapWithPassword,
  wrapWithRecoveryKey,
} from '../../src/infra/crypto/keyring';
import { generateRecoveryKey } from '../../src/infra/crypto/recoveryKey';
import { utf8Decode, utf8Encode } from '../../src/shared/bytes';
import { TEST_PBKDF2_ITERATIONS } from './helpers';

async function makeMaterial() {
  const mk = generateMasterKey();
  const recovery = generateRecoveryKey();
  const material: KeyringMaterial = {
    formatVersion: 1,
    passwordWrap: await wrapWithPassword(mk, 'senha correta 123', {
      pbkdf2Iterations: TEST_PBKDF2_ITERATIONS,
    }),
    recoveryWrap: await wrapWithRecoveryKey(mk, recovery.bytes),
  };
  return { mk: new Uint8Array(mk), recovery, material };
}

describe('AES-256-GCM', () => {
  it('cifra/decifra e detecta AAD ou conteúdo alterado', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const blob = await aesGcmEncrypt(key, utf8Encode('segredo'), 'ctx');
    expect(utf8Decode(await aesGcmDecrypt(key, blob, 'ctx'))).toBe('segredo');
    await expect(aesGcmDecrypt(key, blob, 'outro-ctx')).rejects.toBeInstanceOf(DecryptionError);
    const tampered = {
      ...blob,
      ct: blob.ct.slice(0, -4) + (blob.ct.endsWith('AAAA') ? 'BBBB' : 'AAAA'),
    };
    await expect(aesGcmDecrypt(key, tampered, 'ctx')).rejects.toBeInstanceOf(DecryptionError);
  });

  it('usa IV aleatório distinto a cada cifragem', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
    ]);
    const a = await aesGcmEncrypt(key, utf8Encode('x'), 'c');
    const b = await aesGcmEncrypt(key, utf8Encode('x'), 'c');
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });
});

describe('chaveiro (chave mestra protegida por senha e por chave de recuperação)', () => {
  it('senha e chave de recuperação abrem a MESMA chave mestra', async () => {
    const { mk, recovery, material } = await makeMaterial();
    expect(await unwrapWithPassword(material, 'senha correta 123')).toEqual(mk);
    expect(await unwrapWithRecoveryKey(material, recovery.bytes)).toEqual(mk);
  });

  it('senha ou chave incorretas falham', async () => {
    const { material } = await makeMaterial();
    await expect(unwrapWithPassword(material, 'senha errada 1234')).rejects.toBeInstanceOf(
      DecryptionError,
    );
    await expect(
      unwrapWithRecoveryKey(material, generateRecoveryKey().bytes),
    ).rejects.toBeInstanceOf(DecryptionError);
  });

  it('não guarda a chave mestra em claro e usa sal aleatório', async () => {
    const { mk, material } = await makeMaterial();
    const serialized = JSON.stringify(material);
    expect(serialized).not.toContain(Buffer.from(mk).toString('base64'));
    const other = await makeMaterial();
    expect(other.material.passwordWrap.kdf.salt).not.toBe(material.passwordWrap.kdf.salt);
  });

  it('as chaves de sessão não são exportáveis e a MK é apagada do buffer', async () => {
    const mk = generateMasterKey();
    const keys = await deriveSessionKeys(mk);
    expect(keys.dataKey.extractable).toBe(false);
    expect(keys.indexKey.extractable).toBe(false);
    expect(mk.every((b) => b === 0)).toBe(true);
  });
});

describe('cifragem de campos e índice cego', () => {
  it('campo cifrado só abre no mesmo registro/campo e índice cego é determinístico', async () => {
    const mk = generateMasterKey();
    const copy = new Uint8Array(mk);
    const keys = await deriveSessionKeys(mk);
    const keysAgain = await deriveSessionKeys(copy);

    const enc = await encryptField(keys, 'employees', 'cpf', 'id-1', '123.456.789-09');
    expect(JSON.stringify(enc)).not.toContain('123.456');
    expect(await decryptField(keysAgain, 'employees', 'cpf', 'id-1', enc)).toBe('123.456.789-09');
    await expect(decryptField(keys, 'employees', 'cpf', 'id-2', enc)).rejects.toBeInstanceOf(
      DecryptionError,
    );
    await expect(decryptField(keys, 'employees', 'rg', 'id-1', enc)).rejects.toBeInstanceOf(
      DecryptionError,
    );

    const i1 = await blindIndex(keys, 'cpf', '12345678909');
    expect(await blindIndex(keysAgain, 'cpf', '12345678909')).toBe(i1);
    expect(await blindIndex(keys, 'cpf', '12345678900')).not.toBe(i1);
    expect(await blindIndex(keys, 'rg', '12345678909')).not.toBe(i1);
  });
});
