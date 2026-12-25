import { AssessmentKind, AssessmentStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { afterAllowing, finalSitting, isResumable, type EarlierFinalResult, type FinalSchedule, type FinalSitting } from "@/lib/final-sitting";

/** The schedule row that covers learners in no classroom is keyed by this. */
export const NO_CLASSROOM = "none";

export const scheduleKey = (classroomId: string | null | undefined) => classroomId ?? NO_CLASSROOM;

/** The live final of a course, or null if none is built. */
export function activeFinalAssessment(courseId: string) {
  return db.assessment.findFirst({
    where: { courseId, kind: AssessmentKind.FINAL, status: AssessmentStatus.ACTIVE },
    select: { id: true, title: true, timeLimitSeconds: true, passPercentage: true, questionsPerAttempt: true, createdAt: true, _count: { select: { questions: true } } },
  });
}

/** Every schedule of the course, by classroom id (or NO_CLASSROOM). */
export async function loadFinalSchedules(courseId: string): Promise<Map<string, FinalSchedule>> {
  const rows = await db.finalAssessmentSchedule.findMany({ where: { courseId } });
  return new Map(rows.map((row) => [scheduleKey(row.classroomId), { opensAt: row.opensAt, closesAt: row.closesAt }]));
}

export type FinalAttemptSummary = {
  /** Started on the live final, finished or not: each one uses up an attempt. */
  used: number;
  /** An attempt still inside its own time limit. */
  resumable: { id: string; startedAt: Date } | null;
  /** The score of the last submitted attempt, which is the one that counts; null if none submitted. */
  lastScore: number | null;
  /** Whether that last attempt passed. */
  passed: boolean;
  /** When that last attempt was submitted. */
  lastAt: Date | null;
  /** Started but never submitted and past its time limit: used, and not resumable. */
  abandoned: number;
  /** Stopped by proctoring and waiting for an administrator: nothing can be started until they decide. */
  stopped: boolean;
};

/**
 * Each learner's attempts on the live final. Attempts on an earlier version of
 * the final do not use up an attempt: building the final again is a new sitting.
 * Scores on earlier versions still count; see loadEarlierFinalResults.
 */
export async function loadFinalAttempts(assessmentId: string, timeLimitSeconds: number, employeeIds?: string[], now = new Date()): Promise<Map<string, FinalAttemptSummary>> {
  const attempts = await db.assessmentAttempt.findMany({
    where: { assessmentId, ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) },
    select: { id: true, employeeId: true, status: true, startedAt: true, submittedAt: true, scorePercent: true, passed: true },
    orderBy: { startedAt: "asc" },
  });
  const summaries = new Map<string, FinalAttemptSummary>();
  for (const attempt of attempts) {
    const summary = summaries.get(attempt.employeeId) ?? { ...emptyAttempts };
    summary.used += 1;
    if (attempt.status === "SUBMITTED") {
      // The LAST one counts, not the best: an admin who lets someone sit it again means the new result to stand.
      const at = attempt.submittedAt ?? attempt.startedAt;
      if (!summary.lastAt || at >= summary.lastAt) { summary.lastScore = attempt.scorePercent; summary.passed = attempt.passed; summary.lastAt = at; }
    } else if (isResumable(attempt, timeLimitSeconds, now)) {
      summary.resumable = { id: attempt.id, startedAt: attempt.startedAt };
    } else if (attempt.status === "IN_PROGRESS") {
      summary.abandoned += 1;
    } else if (attempt.status === "STOPPED" && !attempt.submittedAt) {
      summary.stopped = true;
    }
    summaries.set(attempt.employeeId, summary);
  }
  return summaries;
}

/** Each learner's last submitted score on the course's retired finals, for those who have one. */
export async function loadEarlierFinalResults(courseId: string, employeeIds: string[]): Promise<Map<string, EarlierFinalResult>> {
  const attempts = await db.assessmentAttempt.findMany({
    where: {
      status: "SUBMITTED",
      employeeId: { in: employeeIds },
      assessment: { courseId, kind: AssessmentKind.FINAL, status: AssessmentStatus.INACTIVE },
    },
    select: { employeeId: true, scorePercent: true, passed: true, submittedAt: true, assessment: { select: { version: true } } },
    orderBy: { submittedAt: "asc" },
  });
  const latest = new Map<string, EarlierFinalResult>();
  for (const attempt of attempts) {
    const held = latest.get(attempt.employeeId);
    // Oldest first, so a later attempt replaces an earlier one, higher or not.
    if (!held || (attempt.submittedAt ?? 0) >= (held.submittedAt ?? 0)) {
      latest.set(attempt.employeeId, { score: attempt.scorePercent, passed: attempt.passed, version: attempt.assessment.version, submittedAt: attempt.submittedAt });
    }
  }
  return latest;
}

export const emptyAttempts: FinalAttemptSummary = { used: 0, resumable: null, lastScore: null, passed: false, lastAt: null, abandoned: 0, stopped: false };

/** The one question everything asks: may this learner start the final now? */
export function sittingForEnrollment(
  enrollment: { classroomId: string | null; finalAttemptsAllowed: number; finalAdminOpened: boolean },
  schedules: Map<string, FinalSchedule>,
  attempts: FinalAttemptSummary,
  now = new Date(),
): FinalSitting {
  return finalSitting({
    now,
    schedule: schedules.get(scheduleKey(enrollment.classroomId)) ?? null,
    attemptsUsed: attempts.used,
    attemptsAllowed: enrollment.finalAttemptsAllowed,
    hasResumable: attempts.resumable !== null,
    adminOpened: enrollment.finalAdminOpened,
  });
}

/**
 * One more attempt at the course's live final for this learner, and in whatever the schedule says. A stopped
 * attempt of theirs that was waiting for a decision has thereby had it. Null when there is no such enrolment or final.
 */
export async function grantFinalAttempt(enrollmentId: string) {
  const enrollment = await db.enrollment.findUnique({
    where: { id: enrollmentId },
    select: { id: true, courseId: true, employeeId: true, finalAttemptsAllowed: true, employee: { select: { name: true, employeeCode: true } } },
  });
  if (!enrollment) return null;
  const final = await activeFinalAssessment(enrollment.courseId);
  if (!final) return null;
  const attempts = await loadFinalAttempts(final.id, final.timeLimitSeconds, [enrollment.employeeId]);
  const used = attempts.get(enrollment.employeeId)?.used ?? 0;
  const next = afterAllowing({ attemptsUsed: used, attemptsAllowed: enrollment.finalAttemptsAllowed });
  await db.$transaction([
    db.enrollment.update({ where: { id: enrollment.id }, data: { finalAttemptsAllowed: next.attemptsAllowed, finalAdminOpened: next.adminOpened } }),
    db.assessmentAttempt.updateMany({ where: { assessmentId: final.id, employeeId: enrollment.employeeId, status: "STOPPED", submittedAt: null }, data: { submittedAt: new Date() } }),
  ]);
  return { enrollment, used, allowed: next.attemptsAllowed };
}
