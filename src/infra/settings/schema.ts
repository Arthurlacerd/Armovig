import { z } from 'zod';

/** Limites das configurações (usados na edição e na validação de backups). */
export const settingsSchema = z
  .object({
    inactivityLockMinutes: z.number().int().min(1).max(120),
    backupReminderDays: z.number().int().min(1).max(90),
  })
  .strict();
