/**
 * The database side of supervised Kaushal sittings. The rules themselves are in kaushal-supervision.ts.
 * No server-only imports: kaushal-attempts.ts uses this and the worker imports that.
 */
import { db } from "@/lib/db";
import { sittingState, type SittingState } from "@/lib/kaushal-supervision";

export type CurrentSitting = {
  id: string;
  state: SittingState;
  opensAt: Date;
  closesAt: Date;
  venue: string | null;
  releasedAt: Date | null;
  attemptId: string | null;
  supervisor: { name: string; designation: string; locationPlant: string | null };
};

const include = { supervisor: { select: { name: true, designation: true, locationPlant: true } } } as const;

/** Which of these attempts have been handed in. */
export async function finishedAttempts(attemptIds: (string | null)[]): Promise<Set<string>> {
  const ids = attemptIds.filter((id): id is string => Boolean(id));
  if (!ids.length) return new Set();
  const rows = await db.kaushalAttempt.findMany({ where: { id: { in: ids }, status: "SUBMITTED" }, select: { id: true } });
  return new Set(rows.map((row) => row.id));
}

/** The learner's latest sitting that was not cancelled: scheduling a new one cancels the one before. */
export async function currentSitting(enrollmentId: string, now = new Date()): Promise<CurrentSitting | null> {
  const row = await db.kaushalSitting.findFirst({
    where: { enrollmentId, cancelledAt: null },
    orderBy: { createdAt: "desc" },
    include,
  });
  if (!row) return null;
  const finished = await finishedAttempts([row.attemptId]);
  return { ...row, state: sittingState({ ...row, finished: Boolean(row.attemptId && finished.has(row.attemptId)) }, now) };
}

/**
 * Whether this sitting lets the learner take the given attempt now (null: a new one). A sitting is good for one
 * attempt: after a retest is allowed, a new sitting is needed.
 */
export function allows(sitting: CurrentSitting | null, attemptId: string | null): boolean {
  return Boolean(sitting && sitting.state === "released" && (sitting.attemptId === null || sitting.attemptId === attemptId));
}

export async function linkAttempt(sittingId: string, attemptId: string) {
  await db.kaushalSitting.update({ where: { id: sittingId }, data: { attemptId } });
}

/** Sittings this employee supervises that still need them or ended recently: what puts "Supervise tests" in the menu. */
export function supervisingCount(employeeId: string, now = new Date()) {
  return db.kaushalSitting.count({
    where: { supervisorId: employeeId, cancelledAt: null, closesAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } },
  });
}
