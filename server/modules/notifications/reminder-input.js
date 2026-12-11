import { z } from "zod";

export const timeZoneInput = z.string().min(1).max(100).refine(value => {
  try { new Intl.DateTimeFormat('ru-RU', { timeZone: value }); return true; }
  catch { return false; }
});
export const reminderInput = z.object({
  title: z.string().trim().min(1).max(160),
  startOn: z.iso.date(),
  remindAt: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  repeatsDaily: z.boolean(),
}).strict();
export const newReminderInput = reminderInput.extend({ id: z.uuid(), timeZone: timeZoneInput });
export const readInput = z.object({ ids: z.array(z.string().regex(/^[1-9][0-9]{0,18}$/)
  .refine(id => id.length < 19 || id <= '9223372036854775807')).min(1).max(30) }).strict();
