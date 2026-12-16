import { describe, expect, it } from 'vitest';
import { constantTimeEqual, fromBase64, toBase64, toHex } from '../../src/shared/bytes';
import { canonicalJson } from '../../src/shared/canonicalJson';
import { uuidv7, UUID_V7_PATTERN } from '../../src/domain/ids';

describe('bytes', () => {
  it('base64 ida e volta, inclusive buffers grandes', () => {
    const data = new Uint8Array(100_000).map((_, i) => (i * 7919) % 256);
    expect(fromBase64(toBase64(data))).toEqual(data);
  });
  it('comparação em tempo constante', () => {
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
  });
  it('hex', () => expect(toHex(new Uint8Array([0, 15, 255]))).toBe('000fff'));
});

describe('canonicalJson', () => {
  it('é independente da ordem das chaves e omite undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: undefined, b: [3, { z: 1, y: 2 }] } })).toBe(
      '{"a":{"b":[3,{"y":2,"z":1}],"d":2},"b":1}',
    );
  });
  it('recusa números não finitos', () => {
    expect(() => canonicalJson({ a: Number.NaN })).toThrow();
  });
});

describe('uuidv7', () => {
  it('gera UUID v7 válido, único e ordenável por tempo', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(UUID_V7_PATTERN);
    expect(a < b).toBe(true);
    const many = new Set(Array.from({ length: 1000 }, () => uuidv7()));
    expect(many.size).toBe(1000);
  });
});
