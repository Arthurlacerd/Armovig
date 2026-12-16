import { describe, expect, it } from 'vitest';
import { PasswordPolicyError } from '../../src/infra/auth/errors';
import { validatePassword } from '../../src/infra/auth/passwordPolicy';
import {
  delayForFailures,
  INITIAL_THROTTLE,
  isLocked,
  registerFailure,
} from '../../src/infra/auth/throttle';
import { MASK, maskSensitive } from '../../src/infra/audit/mask';

describe('política de senha', () => {
  it('exige ao menos 10 caracteres e não aceita só espaços', () => {
    expect(() => validatePassword('curta')).toThrow(PasswordPolicyError);
    expect(() => validatePassword('          ')).toThrow(PasswordPolicyError);
    expect(() => validatePassword('frase longa e segura')).not.toThrow();
  });
});

describe('atraso progressivo de tentativas', () => {
  it('5 tentativas livres; depois 30 s dobrando até 15 min', () => {
    expect(delayForFailures(4)).toBe(0);
    expect(delayForFailures(5)).toBe(30_000);
    expect(delayForFailures(6)).toBe(60_000);
    expect(delayForFailures(30)).toBe(15 * 60_000);
  });
  it('bloqueia até o instante calculado', () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    let state = INITIAL_THROTTLE;
    for (let i = 0; i < 5; i++) state = registerFailure(state, now);
    expect(isLocked(state, now)).toBe(true);
    expect(isLocked(state, new Date(now.getTime() + 30_001))).toBe(false);
  });
});

describe('máscara de auditoria', () => {
  it('oculta segredos e dados sensíveis em qualquer profundidade', () => {
    const masked = maskSensitive({
      nome: 'Fulano',
      passwordWrap: { salt: 'x' },
      dados: { cpf: '123', chavePix: 'p', contrato: 'C-1' },
      lista: [{ newPassword: 'x' }],
    });
    expect(masked).toEqual({
      nome: 'Fulano',
      passwordWrap: MASK,
      dados: { cpf: MASK, chavePix: MASK, contrato: 'C-1' },
      lista: [{ newPassword: MASK }],
    });
  });
});
