/**
 * Regressão — achado 4 (homologação 0.1.1): sanitização automática e
 * conservadora das justificativas e dos textos de before/after.
 */
import { describe, expect, it } from 'vitest';
import {
  JUSTIFICATION_MAX_LENGTH,
  REDACTED,
  redactSensitiveText,
  sanitizeJustification,
} from '../../src/infra/audit/sanitize';
import { maskSensitive } from '../../src/infra/audit/mask';
import { formatRecoveryKey } from '../../src/infra/crypto/recoveryKey';

const clean = (text: string) => sanitizeJustification(text);

describe('sanitizeJustification — remove dados sensíveis', () => {
  const cases: [string, string, string][] = [
    ['CPF com pontuação', 'Ajuste no cadastro do CPF 123.456.789-09 a pedido', '123.456.789-09'],
    ['CPF sem pontuação', 'cpf 12345678909 conferido', '12345678909'],
    ['CNPJ', 'Cliente 12.345.678/0001-95 pediu revisão', '12.345.678/0001-95'],
    ['e-mail', 'Pedido enviado por joao.silva@empresa.com.br hoje', 'joao.silva@empresa.com.br'],
    ['telefone', 'Contato (11) 98765-4321 confirmou', '98765-4321'],
    ['telefone internacional', 'ligar +55 11 98765-4321', '98765-4321'],
    ['cartão', 'cartão 4111 1111 1111 1111 recusado', '4111 1111 1111 1111'],
    ['senha rotulada', 'Senha: Abc!2026 foi trocada', 'Abc!2026'],
    ['senha com igual', 'password=hunter2xyz; motivo: teste', 'hunter2xyz'],
    ['token', 'token: eyJhbGciOiJIUzI1NiJ9.abc', 'eyJhbGciOiJIUzI1NiJ9'],
    ['UUID', 'registro 01936d3a-7b2c-7def-8abc-0123456789ab corrigido', '01936d3a-7b2c-7def'],
    ['sequência longa de dígitos', 'conta 0012345678 ajustada', '0012345678'],
    ['token alfanumérico longo', 'código AKIA1234567890ABCDEF usado', 'AKIA1234567890ABCDEF'],
  ];
  for (const [label, input, secret] of cases) {
    it(`remove ${label}`, () => {
      const result = clean(input);
      expect(result.text).not.toContain(secret);
      expect(result.text).toContain(REDACTED);
      expect(result.redacted).toBe(true);
    });
  }

  it('remove chave de recuperação (com hífens, com espaços e sem separador)', () => {
    const key = formatRecoveryKey(new Uint8Array(20).fill(7));
    for (const variant of [key, key.replaceAll('-', ' '), key.replaceAll('-', '')]) {
      const result = clean(`Chave usada: ${variant} ontem`);
      expect(result.text).not.toContain(variant);
      expect(result.text).not.toContain(key.slice(0, 9));
      expect(result.redacted).toBe(true);
    }
  });

  it('o rótulo "chave de recuperação:" remove o valor inteiro até o fim da cláusula', () => {
    const result = clean('chave de recuperação: ABCD EFGH JKMN PQRS; motivo: perda');
    expect(result.text).toBe(`chave de recuperação: ${REDACTED}; motivo: perda`);
  });
});

describe('sanitizeJustification — preserva texto legítimo', () => {
  const legit = [
    'Restauração confirmada pelo usuário.',
    'Nova chave gerada; a anterior deixou de funcionar.',
    'Correção do plantão de 16/12/2026 às 10:30, valor R$ 1.500,00.',
    'Ajuste na escala do posto 12 conforme ordem 345.',
    'para isso data hora seta nada mais',
  ];
  for (const text of legit) {
    it(`mantém: ${text}`, () => {
      expect(clean(text)).toEqual({ text, redacted: false });
    });
  }
});

describe('sanitizeJustification — normalização e tamanho', () => {
  it('remove caracteres de controle, invisíveis e bidirecionais e junta espaços', () => {
    const input = 'Linha 1\n\tLinha 2\u0000\u200B\u202Eoculto\u2066 fim\uFEFF';
    const result = clean(input);
    expect(result.text).toBe('Linha 1 Linha 2oculto fim');
    // eslint-disable-next-line no-control-regex -- o teste procura justamente caracteres de controle.
    expect(result.text).not.toMatch(new RegExp('[\\u0000-\\u001F\\u200B\\u202E\\u2066\\uFEFF]'));
  });

  it('normaliza para NFC', () => {
    expect(clean('ação').text).toBe('ação');
  });

  it(`limita a ${JUSTIFICATION_MAX_LENGTH} caracteres (pontos de código) e marca como alterada`, () => {
    const result = clean('á'.repeat(2_000));
    expect(Array.from(result.text)).toHaveLength(JUSTIFICATION_MAX_LENGTH);
    expect(result.text.endsWith('…')).toBe(true);
    expect(result.redacted).toBe(true);
  });

  it('texto só com invisíveis vira vazio', () => {
    expect(clean('​​  \n')).toEqual({ text: '', redacted: false });
  });
});

describe('before/after — redação estreita de textos', () => {
  it('remove CPF, CNPJ, e-mail, chave e "senha: …" de valores de texto', () => {
    const masked = maskSensitive({
      observacao: 'CPF 123.456.789-09, email a@b.com',
      lista: ['senha: segredo123', 'ok'],
      numero: 12345678909,
    }) as Record<string, unknown>;
    expect(JSON.stringify(masked)).not.toMatch(/123\.456|a@b\.com|segredo123/);
    expect(masked.numero).toBe(12345678909);
    expect((masked.lista as string[])[1]).toBe('ok');
  });

  it('não altera dados legítimos de auditoria (arquivo, hash, versões)', () => {
    const after = {
      arquivo: 'armovig-backup-20261216-101500.armovig-backup',
      sha256Conteudo: 'a'.repeat(32) + '0123456789abcdef'.repeat(2),
      appVersion: '0.1.1',
      registros: { auditLog: 12 },
    };
    expect(maskSensitive(after)).toEqual(after);
    expect(redactSensitiveText('  espaços preservados  ')).toBe('  espaços preservados  ');
  });
});
