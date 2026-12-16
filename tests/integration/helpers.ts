import { ArmovigDB } from '../../src/infra/db/database';
import type { MigrationStep } from '../../src/infra/db/migrations';
import { AuthService } from '../../src/infra/auth/authService';

/** Iterações reduzidas SÓ nos testes de unidade/integração (produção: 600.000). */
export const TEST_PBKDF2_ITERATIONS = 1_000;
/** O formato de backup exige no mínimo 100.000 iterações. */
export const TEST_BACKUP_ITERATIONS = 100_000;

let counter = 0;
export function uniqueDbName(): string {
  counter++;
  return `armovig-test-${Date.now()}-${counter}-${Math.random().toString(36).slice(2)}`;
}

export function createTestDb(migrations?: readonly MigrationStep[]): ArmovigDB {
  return new ArmovigDB(uniqueDbName(), migrations);
}

export function createAuth(db: ArmovigDB, clock?: () => Date): AuthService {
  return new AuthService(db, {
    pbkdf2Iterations: TEST_PBKDF2_ITERATIONS,
    appVersion: 'test',
    clock,
  });
}

export const PASSWORD = 'senha-forte-de-teste';

export async function setupInstalled(db: ArmovigDB) {
  const auth = createAuth(db);
  const pending = await auth.prepareSetup({ displayName: 'Gestor Teste', password: PASSWORD });
  const session = await pending.commit();
  return { auth, session, recoveryKey: pending.recoveryKey };
}
