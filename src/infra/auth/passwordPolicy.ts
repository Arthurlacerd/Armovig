import { PasswordPolicyError } from './errors';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 256;

/** Política mínima: comprimento. Frases-senha longas são incentivadas na interface. */
export function validatePassword(password: string): void {
  const length = [...password.normalize('NFC')].length;
  if (length < PASSWORD_MIN_LENGTH) {
    throw new PasswordPolicyError(`A senha deve ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`);
  }
  if (length > PASSWORD_MAX_LENGTH) {
    throw new PasswordPolicyError(`A senha deve ter no máximo ${PASSWORD_MAX_LENGTH} caracteres.`);
  }
  if (password.trim().length === 0) {
    throw new PasswordPolicyError('A senha não pode ser composta apenas de espaços.');
  }
}
