import { uuidv7 } from '../../domain/ids';
import { type Clock, nowIso, systemClock } from '../../domain/time';
import { type Bytes, wipe } from '../../shared/bytes';
import { appendAudit } from '../audit/auditLog';
import { DecryptionError } from '../crypto/aes';
import {
  deriveSessionKeys,
  generateMasterKey,
  type KeyringOptions,
  type SessionKeys,
  unwrapWithPassword,
  unwrapWithRecoveryKey,
  wrapWithPassword,
  wrapWithRecoveryKey,
} from '../crypto/keyring';
import { CryptoParamsError, type KdfPolicy, PRODUCTION_KDF_POLICY } from '../crypto/params';
import { generateRecoveryKey, parseRecoveryKey } from '../crypto/recoveryKey';
import type { ArmovigDB } from '../db/database';
import {
  ADMIN_NAME_MAX_LENGTH,
  type AdminRecord,
  DEFAULT_SETTINGS,
  type InstallationInfo,
  type KeyringRecord,
  type LoginThrottleState,
  META_KEYS,
} from '../db/records';
import {
  AlreadyInitializedError,
  InvalidCredentialsError,
  InvalidRecoveryKeyError,
  KeyringInvalidError,
  NotInitializedError,
  PasswordPolicyError,
  ThrottledError,
} from './errors';
import { validatePassword } from './passwordPolicy';
import { INITIAL_THROTTLE, isLocked, registerFailure } from './throttle';

export interface Session {
  keys: SessionKeys;
  adminName: string;
  startedAt: string;
}

/**
 * Operação preparada em duas etapas: a chave de recuperação é mostrada ao usuário
 * e só é gravada quando ele confirma que a guardou (`commit`). `discard` apaga a
 * chave mestra da memória sem gravar nada.
 */
export interface PendingRecoveryKey {
  recoveryKey: string;
  commit(): Promise<Session>;
  discard(): void;
}

export interface AuthServiceOptions extends KeyringOptions {
  clock?: Clock;
  appVersion?: string;
}

const UNAUTHENTICATED_ACTOR = 'não autenticado';

export class AuthService {
  private readonly clock: Clock;
  private readonly policy: KdfPolicy;

  constructor(
    private readonly db: ArmovigDB,
    private readonly options: AuthServiceOptions = {},
  ) {
    this.clock = options.clock ?? systemClock;
    this.policy = options.kdfPolicy ?? PRODUCTION_KDF_POLICY;
  }

  async isInitialized(): Promise<boolean> {
    return (await this.db.keyring.get('primary')) !== undefined;
  }

  async getAdminName(): Promise<string | undefined> {
    return (await this.db.admin.get('admin'))?.displayName;
  }

  /** Instante até o qual novas tentativas estão bloqueadas, se houver. */
  async getLockedUntil(): Promise<string | undefined> {
    const state = await this.readThrottle();
    return isLocked(state, this.clock()) ? state.lockedUntil : undefined;
  }

  // ---------------------------------------------------------------- configuração inicial

  async prepareSetup(input: {
    displayName: string;
    password: string;
  }): Promise<PendingRecoveryKey> {
    const displayName = input.displayName.trim();
    if (displayName.length < 2) throw new PasswordPolicyError('Informe o nome do administrador.');
    if (displayName.length > ADMIN_NAME_MAX_LENGTH) {
      throw new PasswordPolicyError(
        `O nome do administrador deve ter no máximo ${ADMIN_NAME_MAX_LENGTH} caracteres.`,
      );
    }
    validatePassword(input.password);
    if (await this.isInitialized()) throw new AlreadyInitializedError();

    const masterKey = generateMasterKey();
    const recovery = generateRecoveryKey();
    const passwordWrap = await wrapWithPassword(masterKey, input.password, this.options);
    const recoveryWrap = await wrapWithRecoveryKey(masterKey, recovery.bytes);
    wipe(recovery.bytes);

    let done = false;
    return {
      recoveryKey: recovery.display,
      discard: () => {
        done = true;
        wipe(masterKey);
      },
      commit: async () => {
        if (done) throw new Error('Operação já concluída ou descartada.');
        done = true;
        const at = nowIso(this.clock);
        const keyring: KeyringRecord = {
          id: 'primary',
          formatVersion: 1,
          passwordWrap,
          recoveryWrap,
          createdAt: at,
          passwordChangedAt: at,
          recoveryKeyCreatedAt: at,
        };
        const admin: AdminRecord = {
          id: 'admin',
          displayName,
          createdAt: at,
          updatedAt: at,
          lastLoginAt: at,
        };
        const installation: InstallationInfo = {
          installationId: uuidv7(),
          createdAt: at,
          createdWithAppVersion: this.options.appVersion ?? 'desconhecida',
        };
        const db = this.db;
        try {
          await db.transaction('rw', [db.keyring, db.admin, db.meta, db.auditLog], async () => {
            if (await db.keyring.get('primary')) throw new AlreadyInitializedError();
            await db.keyring.add(keyring);
            await db.admin.add(admin);
            await db.meta.put({ key: META_KEYS.installation, value: installation, updatedAt: at });
            await db.meta.put({ key: META_KEYS.settings, value: DEFAULT_SETTINGS, updatedAt: at });
            await appendAudit(
              db.auditLog,
              {
                actor: displayName,
                action: 'instalacao.concluida',
                entity: 'sistema',
                entityId: installation.installationId,
                after: {
                  administrador: displayName,
                  appVersion: installation.createdWithAppVersion,
                },
              },
              this.clock,
            );
          });
        } catch (error) {
          wipe(masterKey);
          throw error;
        }
        return this.openSession(masterKey, displayName);
      },
    };
  }

  // ---------------------------------------------------------------- login

  async login(password: string): Promise<Session> {
    const keyring = await this.requireKeyring();
    await this.assertNotThrottled();
    let masterKey: Bytes;
    try {
      masterKey = await unwrapWithPassword(keyring, password, this.policy);
    } catch (error) {
      if (error instanceof CryptoParamsError) throw new KeyringInvalidError();
      if (error instanceof DecryptionError) {
        await this.recordFailure('auth.login.falhou');
        throw new InvalidCredentialsError();
      }
      throw error;
    }
    const at = nowIso(this.clock);
    const db = this.db;
    const adminName = (await this.getAdminName()) ?? 'Administrador';
    await db.transaction('rw', [db.meta, db.admin, db.auditLog], async () => {
      await db.meta.put({ key: META_KEYS.loginThrottle, value: INITIAL_THROTTLE, updatedAt: at });
      await db.admin.update('admin', { lastLoginAt: at });
      await appendAudit(
        db.auditLog,
        { actor: adminName, action: 'auth.login', entity: 'administrador', entityId: 'admin' },
        this.clock,
      );
    });
    return this.openSession(masterKey, adminName);
  }

  async recordLock(session: Session, reason: 'manual' | 'inatividade'): Promise<void> {
    const db = this.db;
    await db.transaction('rw', db.auditLog, () =>
      appendAudit(
        db.auditLog,
        {
          actor: session.adminName,
          action: reason === 'manual' ? 'auth.bloqueio.manual' : 'auth.bloqueio.inatividade',
          entity: 'administrador',
          entityId: 'admin',
        },
        this.clock,
      ),
    );
  }

  // ---------------------------------------------------------------- troca de senha

  async changePassword(
    session: Session,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    validatePassword(newPassword);
    const keyring = await this.requireKeyring();
    await this.assertNotThrottled();
    let masterKey: Bytes;
    try {
      masterKey = await unwrapWithPassword(keyring, currentPassword, this.policy);
    } catch (error) {
      if (error instanceof CryptoParamsError) throw new KeyringInvalidError();
      if (error instanceof DecryptionError) {
        await this.recordFailure('auth.senha.troca.falhou');
        throw new InvalidCredentialsError('Senha atual incorreta.');
      }
      throw error;
    }
    try {
      const passwordWrap = await wrapWithPassword(masterKey, newPassword, this.options);
      const at = nowIso(this.clock);
      const db = this.db;
      await db.transaction('rw', [db.keyring, db.meta, db.auditLog], async () => {
        await db.keyring.update('primary', { passwordWrap, passwordChangedAt: at });
        await db.meta.put({ key: META_KEYS.loginThrottle, value: INITIAL_THROTTLE, updatedAt: at });
        await appendAudit(
          db.auditLog,
          {
            actor: session.adminName,
            action: 'auth.senha.alterada',
            entity: 'administrador',
            entityId: 'admin',
          },
          this.clock,
        );
      });
    } finally {
      wipe(masterKey);
    }
  }

  // ---------------------------------------------------------------- nova chave de recuperação

  async prepareRecoveryKeyRotation(
    session: Session,
    currentPassword: string,
  ): Promise<PendingRecoveryKey> {
    const keyring = await this.requireKeyring();
    await this.assertNotThrottled();
    let masterKey: Bytes;
    try {
      masterKey = await unwrapWithPassword(keyring, currentPassword, this.policy);
    } catch (error) {
      if (error instanceof CryptoParamsError) throw new KeyringInvalidError();
      if (error instanceof DecryptionError) {
        await this.recordFailure('auth.chave-recuperacao.geracao.falhou');
        throw new InvalidCredentialsError('Senha atual incorreta.');
      }
      throw error;
    }
    const recovery = generateRecoveryKey();
    const recoveryWrap = await wrapWithRecoveryKey(masterKey, recovery.bytes);
    wipe(recovery.bytes);
    wipe(masterKey);
    let done = false;
    return {
      recoveryKey: recovery.display,
      discard: () => {
        done = true;
      },
      commit: async () => {
        if (done) throw new Error('Operação já concluída ou descartada.');
        done = true;
        const at = nowIso(this.clock);
        const db = this.db;
        await db.transaction('rw', [db.keyring, db.auditLog], async () => {
          await db.keyring.update('primary', { recoveryWrap, recoveryKeyCreatedAt: at });
          await appendAudit(
            db.auditLog,
            {
              actor: session.adminName,
              action: 'auth.chave-recuperacao.gerada',
              entity: 'administrador',
              entityId: 'admin',
              justification: 'Nova chave gerada; a anterior deixou de funcionar.',
            },
            this.clock,
          );
        });
        return session;
      },
    };
  }

  // ---------------------------------------------------------------- recuperação de acesso

  /**
   * Recupera o acesso com a chave de recuperação: define nova senha e gera uma
   * NOVA chave de recuperação (a usada é considerada exposta). A chave mestra não
   * muda; portanto, todos os dados são preservados.
   */
  async prepareRecovery(
    recoveryKeyInput: string,
    newPassword: string,
  ): Promise<PendingRecoveryKey> {
    validatePassword(newPassword);
    const keyring = await this.requireKeyring();
    await this.assertNotThrottled();
    const recoveryBytes = parseRecoveryKey(recoveryKeyInput);
    if (!recoveryBytes) {
      throw new InvalidRecoveryKeyError('Formato inválido: confira os 8 grupos de 4 caracteres.');
    }
    let masterKey: Bytes;
    try {
      masterKey = await unwrapWithRecoveryKey(keyring, recoveryBytes, this.policy);
    } catch (error) {
      if (error instanceof CryptoParamsError) throw new KeyringInvalidError();
      if (error instanceof DecryptionError) {
        await this.recordFailure('auth.recuperacao.falhou');
        throw new InvalidRecoveryKeyError();
      }
      throw error;
    } finally {
      wipe(recoveryBytes);
    }
    const passwordWrap = await wrapWithPassword(masterKey, newPassword, this.options);
    const newRecovery = generateRecoveryKey();
    const recoveryWrap = await wrapWithRecoveryKey(masterKey, newRecovery.bytes);
    wipe(newRecovery.bytes);
    let done = false;
    return {
      recoveryKey: newRecovery.display,
      discard: () => {
        done = true;
        wipe(masterKey);
      },
      commit: async () => {
        if (done) throw new Error('Operação já concluída ou descartada.');
        done = true;
        const at = nowIso(this.clock);
        const adminName = (await this.getAdminName()) ?? 'Administrador';
        const db = this.db;
        await db.transaction('rw', [db.keyring, db.meta, db.admin, db.auditLog], async () => {
          await db.keyring.update('primary', {
            passwordWrap,
            recoveryWrap,
            passwordChangedAt: at,
            recoveryKeyCreatedAt: at,
          });
          await db.meta.put({
            key: META_KEYS.loginThrottle,
            value: INITIAL_THROTTLE,
            updatedAt: at,
          });
          await db.admin.update('admin', { lastLoginAt: at });
          await appendAudit(
            db.auditLog,
            {
              actor: adminName,
              action: 'auth.recuperacao.usada',
              entity: 'administrador',
              entityId: 'admin',
              justification:
                'Acesso recuperado com a chave de recuperação; senha redefinida e nova chave emitida.',
            },
            this.clock,
          );
        });
        return this.openSession(masterKey, adminName);
      },
    };
  }

  // ---------------------------------------------------------------- internos

  private async openSession(masterKey: Bytes, adminName: string): Promise<Session> {
    const keys = await deriveSessionKeys(masterKey); // apaga a MK do buffer
    return { keys, adminName, startedAt: nowIso(this.clock) };
  }

  private async requireKeyring(): Promise<KeyringRecord> {
    const keyring = await this.db.keyring.get('primary');
    if (!keyring) throw new NotInitializedError();
    return keyring;
  }

  private async readThrottle(): Promise<LoginThrottleState> {
    const record = await this.db.meta.get(META_KEYS.loginThrottle);
    return (record?.value as LoginThrottleState | undefined) ?? INITIAL_THROTTLE;
  }

  private async assertNotThrottled(): Promise<void> {
    const state = await this.readThrottle();
    if (isLocked(state, this.clock())) throw new ThrottledError(state.lockedUntil!);
  }

  private async recordFailure(action: string): Promise<void> {
    const db = this.db;
    const now = this.clock();
    await db.transaction('rw', [db.meta, db.auditLog], async () => {
      const record = await db.meta.get(META_KEYS.loginThrottle);
      const state = (record?.value as LoginThrottleState | undefined) ?? INITIAL_THROTTLE;
      const next = registerFailure(state, now);
      await db.meta.put({
        key: META_KEYS.loginThrottle,
        value: next,
        updatedAt: now.toISOString(),
      });
      await appendAudit(
        db.auditLog,
        {
          actor: UNAUTHENTICATED_ACTOR,
          action,
          entity: 'administrador',
          entityId: 'admin',
          after: {
            falhasConsecutivas: next.consecutiveFailures,
            bloqueadoAte: next.lockedUntil ?? null,
          },
        },
        this.clock,
      );
    });
  }
}
