import { z } from 'zod';
import { type Clock, nowIso, systemClock } from '../../domain/time';
import { appendAudit } from '../audit/auditLog';
import type { ArmovigDB } from '../db/database';
import {
  type AppSettings,
  DEFAULT_SETTINGS,
  type InstallationInfo,
  META_KEYS,
} from '../db/records';

export const settingsSchema = z.object({
  inactivityLockMinutes: z.number().int().min(1).max(120),
  backupReminderDays: z.number().int().min(1).max(90),
});

export class SettingsService {
  private readonly clock: Clock;

  constructor(
    private readonly db: ArmovigDB,
    clock?: Clock,
  ) {
    this.clock = clock ?? systemClock;
  }

  async get(): Promise<AppSettings> {
    const record = await this.db.meta.get(META_KEYS.settings);
    const parsed = settingsSchema.safeParse({
      ...DEFAULT_SETTINGS,
      ...(record?.value as object | undefined),
    });
    return parsed.success ? parsed.data : DEFAULT_SETTINGS;
  }

  async update(actor: string, patch: Partial<AppSettings>): Promise<AppSettings> {
    const db = this.db;
    return db.transaction('rw', [db.meta, db.auditLog], async () => {
      const before = await this.get();
      const after = settingsSchema.parse({ ...before, ...patch });
      const changed = (Object.keys(after) as (keyof AppSettings)[]).filter(
        (k) => after[k] !== before[k],
      );
      if (changed.length === 0) return before;
      await db.meta.put({ key: META_KEYS.settings, value: after, updatedAt: nowIso(this.clock) });
      await appendAudit(
        db.auditLog,
        {
          actor,
          action: 'configuracoes.alteradas',
          entity: 'configuracoes',
          entityId: META_KEYS.settings,
          before: Object.fromEntries(changed.map((k) => [k, before[k]])),
          after: Object.fromEntries(changed.map((k) => [k, after[k]])),
        },
        this.clock,
      );
      return after;
    });
  }

  async getInstallation(): Promise<InstallationInfo | undefined> {
    return (await this.db.meta.get(META_KEYS.installation))?.value as InstallationInfo | undefined;
  }
}
