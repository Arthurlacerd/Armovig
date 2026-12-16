/**
 * Regressão — ordem de serviço 0.1.2 (homologação independente da 0.1.1):
 * A. limite real de bytes UTF-8 no parser;
 * B. âncora ausente ou não verificável nunca vira "consistente".
 */
import { describe, expect, it, vi } from 'vitest';
import { appendAudit } from '../../src/infra/audit/auditLog';
import {
  compareAuditWithBackup,
  createBackup,
  decryptBackup,
  parseBackupEnvelope,
  readBackupFile,
  sealBackup,
} from '../../src/infra/backup/backupService';
import {
  type BackupEnvelope,
  BackupFormatError,
  type BackupPayload,
} from '../../src/infra/backup/format';
import { BACKUP_LIMITS, BackupLimitError } from '../../src/infra/backup/limits';
import { utf8ByteLength } from '../../src/shared/bytes';
import { createTestDb, setupInstalled } from './helpers';

const MiB = 1024 * 1024;
const BACKUP_PASSWORD = 'senha do backup 2026';

async function installed(extraEntries = 0) {
  const db = createTestDb();
  await setupInstalled(db, { production: true });
  for (let i = 0; i < extraEntries; i++) {
    await appendAudit(db.auditLog, {
      actor: 'G',
      action: `teste.${i}`,
      entity: 'e',
      entityId: '1',
    });
  }
  return db;
}

async function backupOf(db: Awaited<ReturnType<typeof installed>>) {
  const created = await createBackup(db, BACKUP_PASSWORD, { appVersion: '0.1.2-test' });
  const env = parseBackupEnvelope(created.content);
  return { content: created.content, env, payload: await decryptBackup(env, BACKUP_PASSWORD) };
}

/** Sela de novo um conteúdo alterado (backup autêntico, mesmo SHA recalculado). */
async function reseal(payload: BackupPayload): Promise<BackupEnvelope> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(
      (await import('../../src/shared/canonicalJson')).canonicalJson(payload.tables),
    ),
  );
  const contentSha256 = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const counts = Object.fromEntries(Object.entries(payload.tables).map(([k, v]) => [k, v.length]));
  return parseBackupEnvelope(
    await sealBackup({ ...payload, counts, contentSha256 }, BACKUP_PASSWORD),
  );
}

describe('0.1.2 A — tamanho medido em bytes UTF-8 reais', () => {
  it('utf8ByteLength confere com o TextEncoder (ASCII, acentos, CJK, emoji, surrogates isolados)', () => {
    const samples = [
      '',
      'abc',
      'ação',
      '日本語',
      '😀🔒',
      'a\uD800b',
      '\uDC00',
      'x\uD83D',
      'é'.repeat(1000),
    ];
    for (const text of samples) {
      expect(utf8ByteLength(text)).toBe(new TextEncoder().encode(text).length);
    }
    expect(utf8ByteLength('é'.repeat(100), 10)).toBeGreaterThan(10); // parada antecipada
  });

  it('ASCII dentro do limite é aceito; um byte acima é recusado (limite exato)', async () => {
    const { content } = await backupOf(await installed());
    const exact = { ...BACKUP_LIMITS, maxFileBytes: content.length };
    expect(parseBackupEnvelope(content, exact).format).toBe('armovig-backup');
    const below = { ...BACKUP_LIMITS, maxFileBytes: content.length - 1 };
    expect(() => parseBackupEnvelope(content, below)).toThrow(BackupLimitError);
  });

  it('ASCII acima de 64 MiB é recusado pelo parser direto', () => {
    expect(() => parseBackupEnvelope('x'.repeat(BACKUP_LIMITS.maxFileBytes + 1))).toThrow(
      BackupLimitError,
    );
  });

  it('Unicode acima de 64 MiB em UTF-8 é recusado mesmo com content.length abaixo do limite', () => {
    const cases = [
      'é'.repeat(40 * MiB), // 40 Mi unidades, 80 MiB
      '日'.repeat(22 * MiB), // 22 Mi unidades, 66 MiB
      '😀'.repeat(17 * MiB), // 34 Mi unidades, 68 MiB
    ];
    for (const content of cases) {
      expect(content.length).toBeLessThanOrEqual(BACKUP_LIMITS.maxFileBytes);
      // Antes da 0.1.2 isto chegava ao JSON.parse (BackupFormatError); agora é limite.
      expect(() => parseBackupEnvelope(content)).toThrow(BackupLimitError);
    }
  });

  it('Unicode no limite exato em bytes é aceito pela barreira de tamanho', async () => {
    const { content } = await backupOf(await installed());
    // Mesmo envelope com um campo Unicode extra: passa o tamanho e para no esquema estrito.
    const withUnicode = content.replace(/}$/, ',"x":"ééé😀"}');
    const bytes = utf8ByteLength(withUnicode);
    expect(bytes).toBeGreaterThan(withUnicode.length);
    const exact = { ...BACKUP_LIMITS, maxFileBytes: bytes };
    expect(() => parseBackupEnvelope(withUnicode, exact)).toThrow(BackupFormatError);
    const below = { ...BACKUP_LIMITS, maxFileBytes: bytes - 1 };
    expect(() => parseBackupEnvelope(withUnicode, below)).toThrow(BackupLimitError);
  });

  it('arquivo maior que 64 MiB é recusado antes da leitura', async () => {
    const text = vi.fn(async () => '');
    const huge = { size: 64 * MiB + 1, text } as unknown as Blob;
    await expect(readBackupFile(huge)).rejects.toBeInstanceOf(BackupLimitError);
    expect(text).not.toHaveBeenCalled();
  });

  it('decryptBackup com envelope montado fora do parser também é limitado antes de decodificar', async () => {
    const { env } = await backupOf(await installed());
    const decode = vi.spyOn(globalThis, 'atob');
    const huge = { ...env, ciphertext: 'é'.repeat(40 * MiB) };
    await expect(decryptBackup(huge, BACKUP_PASSWORD)).rejects.toBeInstanceOf(BackupLimitError);
    // Só o sal (16 bytes) é decodificado na validação dos parâmetros; o conteúdo cifrado, nunca.
    expect(decode.mock.calls.every(([value]) => String(value).length < 64)).toBe(true);
    decode.mockRestore();
  });
});

describe('0.1.2 B — conferência da trilha: ausência de evidência não é integridade', () => {
  it('backup com âncora válida: consistente', async () => {
    const db = await installed(2);
    const { env } = await backupOf(db);
    const check = await compareAuditWithBackup(db, env, BACKUP_PASSWORD);
    expect(check).toMatchObject({
      status: 'consistente',
      legacyBackup: false,
      anchorSource: 'ancora_do_backup',
    });
  });

  it('backup legado (0.1.0) com registros, sem âncora: referência = último registro verificado', async () => {
    const db = await installed(2);
    const { payload } = await backupOf(db);
    const legacy = { ...payload };
    delete legacy.auditAnchor;
    const env = await reseal(legacy);
    const ok = await compareAuditWithBackup(db, env, BACKUP_PASSWORD);
    expect(ok).toMatchObject({
      status: 'consistente',
      legacyBackup: true,
      anchorSource: 'ultimo_registro_do_backup_legado',
    });
    expect(ok.backupAuditEntries).toBeGreaterThan(0);
    await db.auditLog.where('seq').above(1).delete();
    expect((await compareAuditWithBackup(db, env, BACKUP_PASSWORD)).status).toBe('truncada');
  });

  it('backup legado sem âncora e sem registros: não verificável (antes: "consistente")', async () => {
    const db = await installed(2);
    const { payload } = await backupOf(db);
    const legacy = { ...payload, tables: { ...payload.tables, auditLog: [] } };
    delete legacy.auditAnchor;
    const check = await compareAuditWithBackup(db, await reseal(legacy), BACKUP_PASSWORD);
    expect(check).toMatchObject({
      status: 'nao_verificavel',
      legacyBackup: true,
      anchorSource: null,
      backupAuditEntries: 0,
      comparison: { status: 'nao_verificavel', reason: 'backup_sem_registros' },
    });
  });

  it('backup 0.1.1 sem registros (âncora null): não verificável', async () => {
    const db = await installed();
    const { payload } = await backupOf(db);
    const empty = { ...payload, auditAnchor: null, tables: { ...payload.tables, auditLog: [] } };
    const check = await compareAuditWithBackup(db, await reseal(empty), BACKUP_PASSWORD);
    expect(check).toMatchObject({
      status: 'nao_verificavel',
      legacyBackup: false,
      comparison: { reason: 'backup_sem_registros' },
    });
  });

  it('backup com âncora divergente da trilha local: divergente', async () => {
    const origin = await installed(1);
    const { env } = await backupOf(origin);
    const other = await installed(3); // outra instalação: mesmos números, hashes diferentes
    const check = await compareAuditWithBackup(other, env, BACKUP_PASSWORD);
    expect(check.local.ok).toBe(true);
    expect(check.status).toBe('divergente');
  });

  it('âncora incoerente com a cadeia do próprio backup, ou cadeia do backup inválida: não verificável', async () => {
    const db = await installed(2);
    const { payload } = await backupOf(db);
    const incoherent = { ...payload, auditAnchor: { seq: 1, hash: 'a'.repeat(64) } };
    expect(
      (await compareAuditWithBackup(db, await reseal(incoherent), BACKUP_PASSWORD)).comparison,
    ).toMatchObject({ status: 'nao_verificavel', reason: 'ancora_incoerente' });

    const orphan = { ...payload, tables: { ...payload.tables, auditLog: [] } }; // âncora sem registros
    expect(
      (await compareAuditWithBackup(db, await reseal(orphan), BACKUP_PASSWORD)).comparison,
    ).toMatchObject({ status: 'nao_verificavel', reason: 'ancora_incoerente' });

    const broken = structuredClone(payload);
    (broken.tables.auditLog![0] as Record<string, unknown>).actor = 'adulterado';
    expect(
      (await compareAuditWithBackup(db, await reseal(broken), BACKUP_PASSWORD)).comparison,
    ).toMatchObject({ status: 'nao_verificavel', reason: 'cadeia_do_backup_invalida' });
  });

  it('cadeia local inválida prevalece: nunca "consistente"', async () => {
    const db = await installed(2);
    const { env } = await backupOf(db);
    const first = (await db.auditLog.orderBy('seq').first())!;
    await db.auditLog.update(first.seq, { actor: 'adulterado' }); // o hash armazenado não muda
    const check = await compareAuditWithBackup(db, env, BACKUP_PASSWORD);
    expect(check.local.ok).toBe(false);
    expect(check.comparison.status).toBe('consistente'); // hashes armazenados ainda batem...
    expect(check.status).toBe('cadeia_local_invalida'); // ...mas o resultado geral não é sucesso
  });

  it('truncamento após a geração do backup: truncada', async () => {
    const db = await installed(3);
    const { env } = await backupOf(db);
    await db.auditLog.where('seq').above(2).delete();
    const check = await compareAuditWithBackup(db, env, BACKUP_PASSWORD);
    expect(check.local.ok).toBe(true);
    expect(check.status).toBe('truncada');
  });
});
