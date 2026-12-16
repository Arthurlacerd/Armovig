/**
 * Regressão — achado 3 (homologação 0.1.1): limites de importação e proteção
 * contra bomba de descompressão.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createBackup,
  decryptBackup,
  parseBackupEnvelope,
  readBackupFile,
  sealBackup,
  sealCompressedContent,
} from '../../src/infra/backup/backupService';
import { gunzip, gzip } from '../../src/infra/backup/compression';
import {
  BackupFormatError,
  BackupIntegrityError,
  type BackupPayload,
} from '../../src/infra/backup/format';
import { assertJsonLimits, BACKUP_LIMITS, BackupLimitError } from '../../src/infra/backup/limits';
import { type Bytes, randomBytes, utf8Encode } from '../../src/shared/bytes';
import { createTestDb, setupInstalled } from './helpers';

const MiB = 1024 * 1024;
const BACKUP_PASSWORD = 'senha do backup 2026';

async function realPayload(): Promise<{ payload: BackupPayload; content: string }> {
  const db = createTestDb();
  await setupInstalled(db, { production: true });
  const backup = await createBackup(db, BACKUP_PASSWORD, { appVersion: '0.1.1-test' });
  const payload = await decryptBackup(parseBackupEnvelope(backup.content), BACKUP_PASSWORD);
  return { payload, content: backup.content };
}

/** gzip de N bytes zero, gerado em blocos (sem alocar os N bytes). */
async function gzipZeros(total: number): Promise<Bytes> {
  const chunk = new Uint8Array(MiB);
  let sent = 0;
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (sent >= total) return controller.close();
      const size = Math.min(MiB, total - sent);
      controller.enqueue(size === MiB ? chunk : chunk.subarray(0, size));
      sent += size;
    },
  });
  const compressed = source.pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(compressed).arrayBuffer());
}

describe('achado 3 — tamanho do arquivo (64 MiB)', () => {
  it('arquivo acima do limite é recusado SEM ser lido', async () => {
    const text = vi.fn(async () => '');
    const huge = { size: BACKUP_LIMITS.maxFileBytes + 1, text } as unknown as Blob;
    await expect(readBackupFile(huge)).rejects.toBeInstanceOf(BackupLimitError);
    expect(text).not.toHaveBeenCalled();
  });

  it('arquivo no limite é lido normalmente', async () => {
    const { content } = await realPayload();
    const env = await readBackupFile(new Blob([content]));
    expect(env.format).toBe('armovig-backup');
  });

  it('segunda barreira: conteúdo de texto acima do limite é recusado pelo parser', () => {
    const big = 'x'.repeat(BACKUP_LIMITS.maxFileBytes + 1);
    expect(() => parseBackupEnvelope(big)).toThrow(BackupLimitError);
  });

  it('ciphertext malformado ou curto demais é recusado antes de decodificar', async () => {
    const { content } = await realPayload();
    const env = JSON.parse(content);
    for (const ciphertext of ['abc', 'AAAA', '****', 'A'.repeat(21)]) {
      expect(() => parseBackupEnvelope(JSON.stringify({ ...env, ciphertext }))).toThrow(
        BackupFormatError,
      );
    }
  });

  it('estrutura JSON patológica no envelope é recusada', async () => {
    const { content } = await realPayload();
    const env = JSON.parse(content);
    let deep: unknown = 1;
    for (let i = 0; i < 100; i++) deep = [deep];
    expect(() => parseBackupEnvelope(JSON.stringify({ ...env, extra: deep }))).toThrow(
      BackupLimitError,
    );
  });
});

describe('achado 3 — bomba de descompressão (256 MiB, 100:1 após 1 MiB)', () => {
  it('bomba AUTÊNTICA (selada com a senha correta) é interrompida pela taxa de compressão', async () => {
    const { payload } = await realPayload();
    const bomb = await gzipZeros(64 * MiB); // ~64 KiB comprimidos
    expect(bomb.length).toBeLessThan(MiB);
    const sealed = await sealCompressedContent(bomb, payload, BACKUP_PASSWORD);
    const env = parseBackupEnvelope(sealed);
    await expect(decryptBackup(env, BACKUP_PASSWORD)).rejects.toThrow(/taxa de compressão/);
  });

  it('o contador interrompe a leitura assim que o limite absoluto é ultrapassado', async () => {
    const compressed = await gzip(randomBytes(65_536));
    // Limite absoluto pequeno para exercitar o mesmo caminho sem alocar 256 MiB.
    await expect(
      gunzip(compressed, { maxBytes: 32 * 1024, maxRatio: 100, ratioGraceBytes: MiB }),
    ).rejects.toThrow(/excede/);
  });

  it('conteúdo legítimo dentro da tolerância de 1 MiB passa, mesmo com taxa alta', async () => {
    const zeros = await gzipZeros(MiB - 1);
    expect((await gunzip(zeros)).length).toBe(MiB - 1);
  });

  it('conteúdo legítimo pouco comprimível acima de 1 MiB passa', async () => {
    const data = new Uint8Array(2 * MiB);
    for (let i = 0; i < data.length; i += 65_536) data.set(randomBytes(65_536), i);
    expect((await gunzip(await gzip(data))).length).toBe(2 * MiB);
  });

  it('o limite absoluto de 256 MiB é o aprovado', () => {
    expect(BACKUP_LIMITS).toMatchObject({
      maxFileBytes: 64 * MiB,
      maxDecompressedBytes: 256 * MiB,
      maxCompressionRatio: 100,
      ratioGraceBytes: MiB,
      maxTotalRows: 2_000_000,
      maxStringLength: MiB,
    });
  });
});

describe('achado 3 — limites do conteúdo decifrado', () => {
  it('mais de 2.000.000 de registros no total: recusado', async () => {
    const { payload } = await realPayload();
    // Linhas variadas: compressão realista (abaixo de 100:1), para chegar à contagem.
    const rows = Array.from({ length: BACKUP_LIMITS.maxTotalRows + 1 }, (_, i) => ({
      n: (i * 2_654_435_761) % 4_294_967_296,
    }));
    const sealed = await sealBackup(
      { ...payload, tables: { ...payload.tables, auditLog: rows } },
      BACKUP_PASSWORD,
    );
    await expect(decryptBackup(parseBackupEnvelope(sealed), BACKUP_PASSWORD)).rejects.toThrow(
      /registros no total/,
    );
  }, 30_000);

  it('texto acima de 1 MiB dentro do conteúdo: recusado', async () => {
    const { payload } = await realPayload();
    const meta = [...payload.tables.meta!, { key: 'x', value: 'a'.repeat(MiB + 1), updatedAt: '' }];
    const sealed = await sealBackup(
      { ...payload, tables: { ...payload.tables, meta } },
      BACKUP_PASSWORD,
    );
    await expect(
      decryptBackup(parseBackupEnvelope(sealed), BACKUP_PASSWORD),
    ).rejects.toBeInstanceOf(BackupLimitError);
  });

  it('profundidade e nomes de campo além do limite: recusados', () => {
    let deep: unknown = 'x';
    for (let i = 0; i < BACKUP_LIMITS.maxJsonDepth + 1; i++) deep = { a: deep };
    expect(() => assertJsonLimits(deep)).toThrow(BackupLimitError);
    let ok: unknown = 'x';
    for (let i = 0; i < BACKUP_LIMITS.maxJsonDepth - 1; i++) ok = { a: ok };
    expect(() => assertJsonLimits(ok)).not.toThrow();
    expect(() => assertJsonLimits({ ['k'.repeat(300)]: 1 })).toThrow(BackupLimitError);
  });

  it('conteúdo que não é JSON após decifrar: erro de integridade', async () => {
    const { payload } = await realPayload();
    const sealed = await sealCompressedContent(
      await gzip(utf8Encode('não é json')),
      payload,
      BACKUP_PASSWORD,
    );
    await expect(
      decryptBackup(parseBackupEnvelope(sealed), BACKUP_PASSWORD),
    ).rejects.toBeInstanceOf(BackupIntegrityError);
  });
});
