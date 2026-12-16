import type { KeyringMaterial } from '../crypto/keyring';

/**
 * Registros persistidos na Fase 1. Todos os valores são serializáveis em JSON
 * (strings, números, booleanos, objetos), o que mantém o backup simples e fiel.
 * Datas: ISO 8601 UTC. IDs: UUID v7 ou chaves fixas de registros únicos.
 */

export interface MetaRecord {
  key: string;
  value: unknown;
  updatedAt: string;
}

export interface KeyringRecord extends KeyringMaterial {
  id: 'primary';
  createdAt: string;
  passwordChangedAt: string;
  recoveryKeyCreatedAt: string;
}

export interface AdminRecord {
  id: 'admin';
  displayName: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface AuditRecord {
  /** Sequência autoincremental: ordem da cadeia de hashes. */
  seq?: number;
  id: string;
  at: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  justification?: string;
  prevHash: string;
  hash: string;
}

export interface BackupLogRecord {
  id: string;
  at: string;
  kind: 'export' | 'restore';
  fileName: string;
  appVersion: string;
  schemaVersion: number;
  contentSha256: string;
  counts: Record<string, number>;
}

/** Chaves conhecidas da tabela meta. */
export const META_KEYS = {
  installation: 'installation',
  settings: 'settings',
  loginThrottle: 'loginThrottle',
} as const;

export interface InstallationInfo {
  installationId: string;
  createdAt: string;
  createdWithAppVersion: string;
}

export interface AppSettings {
  /** Bloqueio por inatividade, em minutos. */
  inactivityLockMinutes: number;
  /** Dias sem backup após os quais o lembrete aparece. */
  backupReminderDays: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  inactivityLockMinutes: 10,
  backupReminderDays: 7,
};

export interface LoginThrottleState {
  consecutiveFailures: number;
  lockedUntil?: string;
}
