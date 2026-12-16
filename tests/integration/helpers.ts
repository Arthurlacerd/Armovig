import { ArmovigDB } from '../../src/infra/db/database';
import type { MigrationStep } from '../../src/infra/db/migrations';
import { AuthService } from '../../src/infra/auth/authService';
import { PBKDF2_MIN_ITERATIONS, type KdfPolicy } from '../../src/infra/crypto/params';

/**
 * Iterações reduzidas SÓ nos testes de autenticação (produção: 600.000). O
 * AuthService dos testes recebe uma política que aceita esse valor.
 */
export const TEST_PBKDF2_ITERATIONS = 1_000;
export const TEST_KDF_POLICY: KdfPolicy = { minIterations: 1_000, maxIterations: 10_000_000 };
/** Backups usam sempre a política de produção (mínimo de 600.000). */
export const TEST_BACKUP_ITERATIONS = PBKDF2_MIN_ITERATIONS;

let counter = 0;
export function uniqueDbName(): string {
  counter++;
  return `armovig-test-${Date.now()}-${counter}-${Math.random().toString(36).slice(2)}`;
}

export function createTestDb(migrations?: readonly MigrationStep[]): ArmovigDB {
  return new ArmovigDB(uniqueDbName(), migrations);
}

export function createAuth(
  db: ArmovigDB,
  clock?: () => Date,
  pbkdf2Iterations: number = TEST_PBKDF2_ITERATIONS,
): AuthService {
  return new AuthService(db, {
    pbkdf2Iterations,
    kdfPolicy: TEST_KDF_POLICY,
    appVersion: 'test',
    clock,
  });
}

export const PASSWORD = 'senha-forte-de-teste';

/**
 * Instalação de teste. `production: true` grava o chaveiro com 600.000
 * iterações, exigido para restaurá-lo de um backup (política de produção).
 */
export async function setupInstalled(db: ArmovigDB, options: { production?: boolean } = {}) {
  const auth = createAuth(
    db,
    undefined,
    options.production ? PBKDF2_MIN_ITERATIONS : TEST_PBKDF2_ITERATIONS,
  );
  const pending = await auth.prepareSetup({ displayName: 'Gestor Teste', password: PASSWORD });
  const session = await pending.commit();
  return { auth, session, recoveryKey: pending.recoveryKey };
}
