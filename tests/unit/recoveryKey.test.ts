import { describe, expect, it } from 'vitest';
import {
  formatRecoveryKey,
  generateRecoveryKey,
  parseRecoveryKey,
} from '../../src/infra/crypto/recoveryKey';

describe('chave de recuperação', () => {
  it('gera 8 grupos de 4 caracteres Crockford Base32', () => {
    const { display, bytes } = generateRecoveryKey();
    expect(display).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(bytes).toHaveLength(20);
  });

  it('ida e volta preserva os bytes', () => {
    for (let i = 0; i < 50; i++) {
      const { display, bytes } = generateRecoveryKey();
      expect(parseRecoveryKey(display)).toEqual(bytes);
    }
  });

  it('tolera minúsculas, espaços e confusões I/L→1, O→0', () => {
    const bytes = new Uint8Array(20).fill(0);
    bytes[0] = 0x08; // primeiro caractere "1"
    const display = formatRecoveryKey(bytes);
    const typed = display.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/^1/, 'l');
    expect(parseRecoveryKey(typed)).toEqual(bytes);
  });

  it('rejeita tamanho ou caracteres inválidos', () => {
    expect(parseRecoveryKey('ABCD-EFGH')).toBeNull();
    expect(parseRecoveryKey('UUUU-UUUU-UUUU-UUUU-UUUU-UUUU-UUUU-UUUU')).toBeNull(); // U não pertence ao alfabeto
  });
});
