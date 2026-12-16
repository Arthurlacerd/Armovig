/**
 * Regressão — achado 5 (homologação 0.1.1): validação integral do backup
 * (tabelas, metadados, registros, contagens e unicidade).
 */
import { describe, expect, it } from 'vitest';
import {
  applyRestore,
  createBackup,
  decryptBackup,
  parseBackupEnvelope,
  planRestore,
  sealBackup,
  sealCompressedContent,
} from '../../src/infra/backup/backupService';
import { gzip } from '../../src/infra/backup/compression';
import { BackupIntegrityError, type BackupPayload, type Row } from '../../src/infra/backup/format';
import { CURRENT_ROW_SCHEMAS } from '../../src/infra/backup/rowSchemas';
import {
  MIGRATIONS,
  SCHEMA_VERSION,
  tablesAt,
  uniqueKeyPaths,
} from '../../src/infra/db/migrations';
import { META_KEYS } from '../../src/infra/db/records';
import { canonicalJson } from '../../src/shared/canonicalJson';
import { toHex, utf8Encode } from '../../src/shared/bytes';
import { createAuth, createTestDb, PASSWORD, setupInstalled } from './helpers';

const BACKUP_PASSWORD = 'senha do backup 2026';

async function opened() {
  const db = createTestDb();
  await setupInstalled(db, { production: true });
  const backup = await createBackup(db, BACKUP_PASSWORD, { appVersion: '0.1.1-test' });
  const env = parseBackupEnvelope(backup.content);
  return { db, backup, env, payload: await decryptBackup(env, BACKUP_PASSWORD) };
}

async function sha(tables: Record<string, Row[]>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', utf8Encode(canonicalJson(tables)));
  return toHex(new Uint8Array(digest));
}

/** Gera um backup AUTÊNTICO (selado com a senha) com as tabelas alteradas. */
async function resealed(
  payload: BackupPayload,
  tables: Record<string, Row[]>,
  extra: Partial<BackupPayload> = {},
) {
  const counts = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]));
  const next = { ...payload, tables, counts, contentSha256: await sha(tables), ...extra };
  const env = parseBackupEnvelope(await sealBackup(next, BACKUP_PASSWORD));
  return { env, payload: await decryptBackup(env, BACKUP_PASSWORD) };
}

describe('achado 5 — conjunto de tabelas', () => {
  it('tabela ausente (mesmo com contagens coerentes e SHA válido) é recusada', async () => {
    const { payload } = await opened();
    const rest = { ...payload.tables };
    delete rest.backupLog;
    const { env, payload: p } = await resealed(payload, rest);
    expect(() => planRestore(env.header, p)).toThrow(/Tabelas ausentes no backup: backupLog/);
  });

  it('tabela desconhecida é recusada', async () => {
    const { payload } = await opened();
    const { env, payload: p } = await resealed(payload, { ...payload.tables, intrusa: [] });
    expect(() => planRestore(env.header, p)).toThrow(/Tabelas desconhecidas/);
  });

  it('todas as tabelas do schema atual têm esquema de validação (falha fechada)', () => {
    expect(Object.keys(CURRENT_ROW_SCHEMAS).sort()).toEqual(tablesAt(MIGRATIONS, SCHEMA_VERSION));
  });

  it('tabela sem esquema de validação na versão de destino recusa a restauração', async () => {
    const { env, payload } = await opened();
    const future = [
      ...MIGRATIONS,
      { version: 2, description: 't', destructive: false, stores: { notes: 'id' } },
    ];
    expect(() => planRestore(env.header, payload, { migrations: future })).toThrow(
      /Sem regra de validação para a tabela "notes"/,
    );
  });
});

describe('achado 5 — contagens e metadados', () => {
  it('contagem extra para tabela inexistente é recusada', async () => {
    const { payload } = await opened();
    const tables = payload.tables;
    const counts = {
      ...Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
      fantasma: 0,
    };
    const env = parseBackupEnvelope(await sealBackup({ ...payload, counts }, BACKUP_PASSWORD));
    await expect(decryptBackup(env, BACKUP_PASSWORD)).rejects.toThrow(/contagens não correspondem/);
  });

  it('cabeçalho e conteúdo divergentes (data, versão do app, instalação) são recusados', async () => {
    const { payload } = await opened();
    const variants: [Partial<BackupPayload>, RegExp][] = [
      [{ exportedAt: '2020-01-01T00:00:00.000Z' }, /Data do conteúdo/],
      [{ appVersion: '9.9.9' }, /Versão do app/],
      [
        { installationId: '01936d3a-7b2c-7def-8abc-0123456789ab' },
        /instalação diverge do cabeçalho/,
      ],
      [{ installationId: null }, /instalação diverge do cabeçalho/],
    ];
    for (const [variant, message] of variants) {
      // Cabeçalho gerado a partir do conteúdo ORIGINAL; conteúdo cifrado com a variante.
      const compressed = await gzip(utf8Encode(JSON.stringify({ ...payload, ...variant })));
      const env = parseBackupEnvelope(
        await sealCompressedContent(compressed, payload, BACKUP_PASSWORD),
      );
      await expect(decryptBackup(env, BACKUP_PASSWORD)).rejects.toThrow(message);
    }
  });

  it('instalação dos metadados diferente da declarada no backup é recusada', async () => {
    const { payload } = await opened();
    const meta = payload.tables.meta!.map((r) =>
      r.key === META_KEYS.installation
        ? {
            ...r,
            value: {
              ...(r.value as object),
              installationId: '01936d3a-7b2c-7def-8abc-0123456789ab',
            },
          }
        : r,
    );
    const { env, payload: p } = await resealed(payload, { ...payload.tables, meta });
    expect(() => planRestore(env.header, p)).toThrow(/Identificador da instalação/);
  });

  it('metadados obrigatórios ausentes são recusados', async () => {
    const { payload } = await opened();
    const meta = payload.tables.meta!.filter((r) => r.key !== META_KEYS.settings);
    const { env, payload: p } = await resealed(payload, { ...payload.tables, meta });
    expect(() => planRestore(env.header, p)).toThrow(/dados da instalação/);
  });
});

describe('achado 5 — registros e unicidade', () => {
  const invalidRows: [string, (tables: Record<string, Row[]>) => void][] = [
    [
      'meta com chave desconhecida',
      (t) => t.meta!.push({ key: 'x', value: 1, updatedAt: '2026-01-01T00:00:00.000Z' }),
    ],
    [
      'configuração fora dos limites',
      (t) => {
        const s = t.meta!.find((r) => r.key === META_KEYS.settings)!;
        s.value = { inactivityLockMinutes: 99_999, backupReminderDays: 7 };
      },
    ],
    ['administrador com campo extra', (t) => ((t.admin![0] as Row).isRoot = true)],
    ['administrador com nome vazio', (t) => ((t.admin![0] as Row).displayName = '')],
    ['auditoria com campo extra', (t) => ((t.auditLog![0] as Row).extra = 'x')],
    ['auditoria com hash malformado', (t) => ((t.auditLog![0] as Row).hash = 'zz')],
    [
      'histórico de backup com tipo inválido',
      (t) =>
        t.backupLog!.push({
          id: '01936d3a-7b2c-7def-8abc-0123456789ab',
          at: '2026-01-01T00:00:00.000Z',
          kind: 'outro',
          fileName: 'f',
          appVersion: '1',
          schemaVersion: 1,
          contentSha256: '0'.repeat(64),
          counts: {},
        }),
    ],
    ['chaveiro com campo extra', (t) => ((t.keyring![0] as Row).backdoor = 'x')],
  ];
  for (const [label, mutate] of invalidRows) {
    it(`recusa: ${label}`, async () => {
      const { payload } = await opened();
      const tables = structuredClone(payload.tables);
      mutate(tables);
      const { env, payload: p } = await resealed(payload, tables);
      expect(() => planRestore(env.header, p)).toThrow(BackupIntegrityError);
    });
  }

  it('chave primária duplicada é recusada (antes de tocar o banco)', async () => {
    const { payload } = await opened();
    const tables = structuredClone(payload.tables);
    tables.admin!.push(structuredClone(tables.admin![0]!));
    const { env, payload: p } = await resealed(payload, tables);
    expect(() => planRestore(env.header, p)).toThrow(/Chave duplicada na tabela "admin"/);
  });

  it('índice único duplicado (auditLog.id) é recusado', async () => {
    const { payload } = await opened();
    const tables = structuredClone(payload.tables);
    const copy = { ...structuredClone(tables.auditLog![0]!), seq: 999 };
    tables.auditLog!.push(copy);
    const { env, payload: p } = await resealed(payload, tables, {
      auditAnchor: { seq: 999, hash: (copy as Row).hash as string },
    });
    expect(() => planRestore(env.header, p)).toThrow(/Chave duplicada na tabela "auditLog"/);
  });

  it('caminhos únicos derivados do schema Dexie', () => {
    expect(uniqueKeyPaths('++seq, &id, at, action, [entity+entityId]')).toEqual(['seq', 'id']);
    expect(uniqueKeyPaths('key')).toEqual(['key']);
    expect(uniqueKeyPaths('id, &[a+b], c')).toEqual(['id', ['a', 'b']]);
  });

  it('restauração não traz o bloqueio de tentativas do backup', async () => {
    const { payload, backup } = await opened();
    const tables = structuredClone(payload.tables);
    tables.meta!.push({
      key: META_KEYS.loginThrottle,
      value: { consecutiveFailures: 9, lockedUntil: '2999-01-01T00:00:00.000Z' },
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const { env, payload: p } = await resealed(payload, tables);
    const fresh = createTestDb();
    await applyRestore(fresh, planRestore(env.header, p), {
      actor: 'G',
      fileName: backup.fileName,
      appVersion: 'x',
    });
    expect(await fresh.meta.get(META_KEYS.loginThrottle)).toBeUndefined();
    await expect(createAuth(fresh).login(PASSWORD)).resolves.toBeDefined();
  });

  it('backup íntegro continua restaurando', async () => {
    const { env, payload } = await opened();
    const plan = planRestore(env.header, payload);
    expect(plan.backupCounts).toEqual(payload.counts);
  });
});
