import { redactSensitiveText } from './sanitize';

/**
 * Mascara valores sensíveis antes de gravá-los na auditoria. A auditoria registra
 * QUE algo mudou, nunca o segredo em si (senhas, material de chave, dados bancários, CPF).
 */
export const MASK = '[protegido]';

const EXACT_KEYS = new Set(['iv', 'ct', 'salt', 'rg', 'blob']);
const SUBSTRINGS = [
  'password',
  'senha',
  'secret',
  'token',
  'recovery',
  'wrap',
  'pix',
  'bank',
  'cpf',
  'masterkey',
];

export function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase();
  return EXACT_KEYS.has(k) || SUBSTRINGS.some((s) => k.includes(s));
}

/**
 * Mascara por nome de campo e, desde a 0.1.1, também remove de textos os dados
 * sensíveis reconhecíveis (CPF, CNPJ, e-mail, chave de recuperação, "senha: …").
 */
export function maskSensitive(value: unknown): unknown {
  if (typeof value === 'string') return redactSensitiveText(value);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(maskSensitive);
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = isSensitiveKey(key) ? MASK : maskSensitive(v);
  }
  return out;
}
