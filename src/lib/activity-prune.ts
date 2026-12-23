import { db } from "@/lib/db";
import { activityCutoff } from "@/lib/activity-log";

/**
 * Delete Activity History older than seven days, so the table stays small.
 * Runs once a day in the worker, and whenever the history page is opened, so a
 * server without the worker's clock (a test copy) is kept tidy too.
 */
export async function pruneActivityLog(now: Date = new Date()): Promise<number> {
  const result = await db.auditLog.deleteMany({ where: { createdAt: { lt: activityCutoff(now) } } });
  return result.count;
}
