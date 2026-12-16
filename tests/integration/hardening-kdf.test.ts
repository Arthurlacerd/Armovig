/* eslint-disable @typescript-eslint/no-explicit-any -- os testes manipulam JSON arbitrário. */
/**
 * Regressão — achado 2 (homologação 0.1.1): limites e validação de TODOS os
 * parâmetros criptográficos antes de qualquer derivação.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyRestore,
  createBackup,
  decryptBackup,
  parseBackupEnvelope,
  planRestore,
  sealBackup,
} from '../../src/infra/backup/backupService';
import { BackupFormatError, BackupIntegrityError } from '../../src/infra/backup/format';
import { KeyringInvalidError } from '../../src/infra/auth/errors';
import { AuthService } from '../../src/infra/auth/authService';
import { META_KEYS, type LoginThrottleState } from '../../src/infra/db/records';
import { deriveKeyFromPassword } from '../../src/infra/crypto/kdf';
import { assertKeyringMaterial, RECOVERY_INFO } from '../../src/infra/crypto/keyring';
import {
  CryptoParamsError,
  PBKDF2_MAX_ITERATIONS,
  PBKDF2_MIN_ITERATIONS,
} from '../../src/infra/crypto/params';
import { toBase64 } from '../../src/shared/bytes';
import { createTestDb, PASSWORD, setupInstalled } from './helpers';

const BACKUP_PASSWORD = 'senha do backup 2026';
const opts = { appVersion: '0.1.1-test' };

async function installedBackup() {
  const db = createTestDb();
  const ctx = await setupInstalled(db, { production: true });
  const backup = await createBackup(db, BACKUP_PASSWORD, opts);
  return { db, ...ctx, backup };
}

function withHeader(content: string, patch: (header: Record<string, any>) => void): string {
  const env = JSON.parse(content);
  patch(env.header);
  return JSON.stringify(env);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('achado 2 — política PBKDF2 (600.000 a 10.000.000)', () => {
  it('a derivação recusa iterações fora da política antes de chamar o WebCrypto', async () => {
    const spy = vi.spyOn(crypto.subtle, 'deriveBits');
    const spyKey = vi.spyOn(crypto.subtle, 'deriveKey');
    const salt = toBase64(new Uint8Array(16));
    for (const iterations of [
      PBKDF2_MIN_ITERATIONS - 1,
      PBKDF2_MAX_ITERATIONS + 1,
      2_000_000_000,
      0,
      -1,
      1.5,
      Number.NaN,
    ]) {
      await expect(
        deriveKeyFromPassword('senha', { name: 'PBKDF2', hash: 'SHA-256', iterations, salt }),
      ).rejects.toBeInstanceOf(CryptoParamsError);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(spyKey).not.toHaveBeenCalled();
  });

  it('cabeçalho de backup com iterações acima do máximo é recusado na leitura, de imediato', async () => {
    const { backup } = await installedBackup();
    const evil = withHeader(backup.content, (h) => (h.kdf.iterations = 2_000_000_000));
    const start = performance.now();
    expect(() => parseBackupEnvelope(evil)).toThrow(BackupFormatError);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it('decryptBackup valida de novo antes de derivar (envelope montado sem o parser)', async () => {
    const { backup } = await installedBackup();
    const env = parseBackupEnvelope(backup.content);
    const spy = vi.spyOn(crypto.subtle, 'deriveKey');
    const evil = {
      ...env,
      header: { ...env.header, kdf: { ...env.header.kdf, iterations: 50_000_000 } },
    };
    await expect(decryptBackup(evil, BACKUP_PASSWORD)).rejects.toBeInstanceOf(BackupFormatError);
    expect(spy).not.toHaveBeenCalled();
  });

  it('abaixo do mínimo, sal ou IV de tamanho errado, campos extras: recusados', async () => {
    const { backup } = await installedBackup();
    const cases: ((h: Record<string, any>) => void)[] = [
      (h) => (h.kdf.iterations = 100_000),
      (h) => (h.kdf.salt = toBase64(new Uint8Array(8))),
      (h) => (h.kdf.salt = toBase64(new Uint8Array(64))),
      (h) => (h.cipher.iv = toBase64(new Uint8Array(16))),
      (h) => (h.cipher.iv = 'não é base64'),
      (h) => (h.kdf.hash = 'SHA-1'),
      (h) => (h.kdf.extra = 1),
      (h) => (h.extra = 'x'),
    ];
    for (const patch of cases) {
      expect(() => parseBackupEnvelope(withHeader(backup.content, patch))).toThrow(
        BackupFormatError,
      );
    }
  });

  it('limites exatos 600.000 e 10.000.000 são aceitos', async () => {
    const { backup } = await installedBackup();
    const env = parseBackupEnvelope(backup.content);
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    expect(env.header.kdf.iterations).toBe(PBKDF2_MIN_ITERATIONS);
    const atMax = await sealBackup(payload, BACKUP_PASSWORD, {
      pbkdf2Iterations: PBKDF2_MAX_ITERATIONS,
    });
    const reopened = parseBackupEnvelope(atMax);
    expect(reopened.header.kdf.iterations).toBe(PBKDF2_MAX_ITERATIONS);
    expect((await decryptBackup(reopened, BACKUP_PASSWORD)).contentSha256).toBe(
      payload.contentSha256,
    );
  }, 30_000);

  it('o app não gera backup com iterações fora da política', async () => {
    const db = createTestDb();
    await setupInstalled(db, { production: true });
    await expect(
      createBackup(db, BACKUP_PASSWORD, { ...opts, pbkdf2Iterations: 100_000 }),
    ).rejects.toBeInstanceOf(CryptoParamsError);
  });
});

describe('achado 2 — chaveiro validado antes de qualquer derivação', () => {
  it('assertKeyringMaterial recusa iterações, sal, IV, tamanho de bloco e contexto HKDF inválidos', async () => {
    const db = createTestDb();
    await setupInstalled(db, { production: true });
    const keyring = (await db.keyring.get('primary'))!;
    expect(() => assertKeyringMaterial(keyring)).not.toThrow();
    const mutations: ((k: any) => void)[] = [
      (k) => (k.passwordWrap.kdf.iterations = 1_000),
      (k) => (k.passwordWrap.kdf.iterations = 20_000_000),
      (k) => (k.passwordWrap.kdf.salt = toBase64(new Uint8Array(4))),
      (k) => (k.passwordWrap.blob.iv = toBase64(new Uint8Array(16))),
      (k) => (k.passwordWrap.blob.ct = toBase64(new Uint8Array(64))),
      (k) => (k.recoveryWrap.kdf.info = `${RECOVERY_INFO}-x`),
      (k) => (k.recoveryWrap.blob.ct = toBase64(new Uint8Array(8))),
      (k) => (k.formatVersion = 2),
    ];
    for (const mutate of mutations) {
      const copy = structuredClone(keyring);
      mutate(copy);
      expect(() => assertKeyringMaterial(copy)).toThrow(CryptoParamsError);
    }
  });

  it('chaveiro adulterado no IndexedDB: login acusa chaveiro inválido, sem travar e sem contar tentativa', async () => {
    const db = createTestDb();
    await setupInstalled(db, { production: true });
    const keyring = (await db.keyring.get('primary'))!;
    await db.keyring.put({
      ...keyring,
      passwordWrap: {
        ...keyring.passwordWrap,
        kdf: { ...keyring.passwordWrap.kdf, iterations: 2_000_000_000 },
      },
    });
    const spy = vi.spyOn(crypto.subtle, 'deriveKey');
    const auth = new AuthService(db, { appVersion: 'test' }); // política de produção
    const start = performance.now();
    await expect(auth.login(PASSWORD)).rejects.toBeInstanceOf(KeyringInvalidError);
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(spy).not.toHaveBeenCalled();
    const throttle = (await db.meta.get(META_KEYS.loginThrottle))?.value as
      LoginThrottleState | undefined;
    expect(throttle?.consecutiveFailures ?? 0).toBe(0);
  });

  it('backup cujo chaveiro está fora da política é recusado na restauração', async () => {
    const { backup } = await installedBackup();
    const env = parseBackupEnvelope(backup.content);
    const payload = await decryptBackup(env, BACKUP_PASSWORD);
    const weak = structuredClone(payload);
    (weak.tables.keyring![0] as any).passwordWrap.kdf.iterations = 1_000;
    expect(() => planRestore(env.header, weak)).toThrow(BackupIntegrityError);
    const otherInfo = structuredClone(payload);
    (otherInfo.tables.keyring![0] as any).recoveryWrap.kdf.info = 'outro-contexto';
    expect(() => planRestore(env.header, otherInfo)).toThrow(BackupIntegrityError);
  });

  it('chaveiro de 600.000 iterações restaurado continua abrindo com a política de produção', async () => {
    const { backup } = await installedBackup();
    const env = parseBackupEnvelope(backup.content);
    const plan = planRestore(env.header, await decryptBackup(env, BACKUP_PASSWORD));
    const fresh = createTestDb();
    await applyRestore(fresh, plan, {
      actor: 'Gestor',
      fileName: backup.fileName,
      appVersion: 'x',
    });
    const session = await new AuthService(fresh, { appVersion: 'test' }).login(PASSWORD);
    expect(session.adminName).toBe('Gestor Teste');
  });
});
