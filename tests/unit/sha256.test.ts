import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256, sha256Hex } from '../../src/infra/crypto/sha256';
import { toHex } from '../../src/shared/bytes';

describe('sha256 síncrono', () => {
  it('confere com vetores oficiais FIPS 180-4', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('confere com a implementação nativa para tamanhos variados (incluindo bordas de bloco)', () => {
    for (const len of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 4096]) {
      const data = crypto.getRandomValues(new Uint8Array(len));
      expect(toHex(sha256(data))).toBe(createHash('sha256').update(data).digest('hex'));
    }
  });

  it('trata texto UTF-8 (acentos)', () => {
    const text = 'Segurança — São Paulo ç ã é';
    expect(sha256Hex(text)).toBe(createHash('sha256').update(text, 'utf8').digest('hex'));
  });
});
