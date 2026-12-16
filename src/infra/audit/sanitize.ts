/**
 * Sanitização de textos livres gravados na auditoria (revisão de homologação,
 * achado 4 — ADR 0008).
 *
 * Política aprovada: automática e conservadora. Na dúvida, o trecho é removido.
 * O texto original NUNCA é gravado: a sanitização acontece antes do hash e da
 * gravação, e nada do conteúdo removido fica no registro (apenas a marcação
 * `justificationRedacted: true`).
 *
 * Limite honesto: é uma heurística por padrões. Nomes próprios, endereços e
 * dados descritos por extenso não são reconhecidos. A orientação na interface
 * (quando houver campos de justificativa, Fase 2+) continua necessária.
 */
export const REDACTED = '[dado removido]';
export const JUSTIFICATION_MAX_LENGTH = 500;

/** Controles C0/C1 (exceto espaços), hífen suave, largura zero, marcas e isolantes bidirecionais, BOM. */
const INVISIBLE = new RegExp(
  '[\\u0000-\\u0008\\u000E-\\u001F\\u007F-\\u009F\\u00AD\\u061C\\u180E' +
    '\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\uFEFF]',
  'gu',
);

const CROCKFORD = '[0-9A-HJKMNP-TV-Z]';

interface Rule {
  pattern: RegExp;
  replace: (match: string, ...groups: string[]) => string;
}

const redact = () => REDACTED;

/** Rótulo de segredo seguido de valor: o rótulo fica, o valor sai (até `;` ou o fim). */
const SECRET_ASSIGNMENT: Rule = {
  pattern:
    /\b(senha|password|passwd|pwd|pin|token|segredo|secret|api[ _-]?key|chave(?: de recupera[çc][ãa]o| de acesso| privada)?)(\s*[:=]\s*)[^;]+/giu,
  replace: (_m, label: string, sep: string) =>
    `${label}${sep.trim() === '=' ? '=' : ': '}${REDACTED}`,
};

const EMAIL: Rule = {
  pattern: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu,
  replace: redact,
};

/** Chave de recuperação: 8 grupos de 4 (com hífens ou espaços). Com espaços, exige um dígito para não pegar palavras comuns. */
const RECOVERY_KEY: Rule = {
  pattern: new RegExp(`\\b${CROCKFORD}{4}(?:[-\\s]${CROCKFORD}{4}){7}\\b`, 'giu'),
  replace: (m) => (/-/.test(m) || /\d/.test(m) ? REDACTED : m),
};

const UUID: Rule = {
  pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu,
  replace: redact,
};

/** Cartões: 4 grupos de 4 dígitos (13–19 dígitos com separadores). */
const CARD: Rule = { pattern: /\b\d{4}(?:[ .-]?\d{4}){2}[ .-]?\d{1,7}\b/gu, replace: redact };

const CNPJ: Rule = { pattern: /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/gu, replace: redact };

const CPF: Rule = { pattern: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/gu, replace: redact };

/** Telefones brasileiros: (11) 98765-4321, +55 11 98765-4321, 98765-4321. */
const PHONE: Rule = {
  pattern: /(?:\+?55\s?)?(?:\(\d{2}\)\s?|\b\d{2}\s)?\b9?\d{4}[-\s]\d{4}\b/gu,
  replace: redact,
};

/** Tokens longos com letras e dígitos (chaves, hashes, códigos de acesso). */
const LONG_TOKEN: Rule = {
  pattern:
    /(?<![\p{L}\p{N}])(?=[\p{L}\p{N}_+/=-]*\d)(?=[\p{L}\p{N}_+/=-]*\p{L})[\p{L}\p{N}_+/=-]{16,}/gu,
  replace: redact,
};

/** Sequências de 6 ou mais dígitos seguidos (documentos, contas, protocolos). Datas e valores com separadores ficam. */
const DIGIT_RUN: Rule = { pattern: /\d{6,}/gu, replace: redact };

/** Regras do texto livre (justificativas): conservadoras. */
const JUSTIFICATION_RULES: readonly Rule[] = [
  SECRET_ASSIGNMENT,
  EMAIL,
  RECOVERY_KEY,
  UUID,
  CARD,
  CNPJ,
  CPF,
  PHONE,
  LONG_TOKEN,
  DIGIT_RUN,
];

/**
 * Regras para valores de texto em `before`/`after`: mais estreitas, para não
 * destruir dados legítimos de auditoria (nomes de arquivo, hashes, versões).
 */
const VALUE_RULES: readonly Rule[] = [SECRET_ASSIGNMENT, EMAIL, RECOVERY_KEY, CNPJ, CPF];

function applyRules(text: string, rules: readonly Rule[]): string {
  let out = text;
  for (const rule of rules) {
    out = out.replace(
      rule.pattern,
      rule.replace as (substring: string, ...args: string[]) => string,
    );
  }
  if (out === text) return text;
  // Marcadores vizinhos viram um só.
  return out
    .replace(new RegExp(`(?:${escape(REDACTED)}[\\s,.;-]*){2,}`, 'gu'), `${REDACTED} `)
    .trim();
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface SanitizedText {
  text: string;
  /** true se algo foi removido ou encurtado. */
  redacted: boolean;
}

/**
 * Normaliza (NFC), remove caracteres invisíveis e de controle, junta espaços,
 * remove dados sensíveis reconhecíveis e limita a 500 caracteres.
 */
export function sanitizeJustification(input: string): SanitizedText {
  const normalized = input.normalize('NFC').replace(INVISIBLE, '').replace(/\s+/gu, ' ').trim();
  let text = applyRules(normalized, JUSTIFICATION_RULES);
  let redacted = text !== normalized;
  const chars = Array.from(text);
  if (chars.length > JUSTIFICATION_MAX_LENGTH) {
    text = `${chars
      .slice(0, JUSTIFICATION_MAX_LENGTH - 1)
      .join('')
      .trimEnd()}…`;
    redacted = true;
  }
  return { text, redacted };
}

/** Sanitização estreita para textos dentro de `before`/`after`. */
export function redactSensitiveText(input: string): string {
  return applyRules(input, VALUE_RULES);
}
