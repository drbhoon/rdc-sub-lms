/** Saving and submitting a test attempt. Shared by the web route and the worker. */
import { AssessmentKind, Prisma } from "@prisma/client";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { pastSubmitting, readDraft, scoreDraft, type Draft } from "@/lib/assessment-draft";
import { selectAttemptQuestions } from "@/lib/assessment-selection";
import { stoppedReasons } from "@/lib/proctor-stopped";

/** Holds the attempt's row until the transaction ends, so a save and a submit can never cross each other. */
async function lockAttempt(tx: Prisma.TransactionClient, attemptId: string) {
  await tx.$executeRaw`SELECT 1 FROM "AssessmentAttempt" WHERE "id" = ${attemptId} FOR UPDATE`;
  return tx.assessmentAttempt.findUnique({ where: { id: attemptId }, include: { assessment: { include: { questions: true } }, enrollment: true } });
}

// A whole classroom can press Submit in the same minute: wait for a turn rather than give up after 2 seconds.
const PATIENT = { maxWait: 15_000, timeout: 20_000 };

/** Keep the answers picked so far. They are added to what is already saved, never replacing it wholesale. */
export async function saveDraft(attemptId: string, employeeId: string, answers: Draft): Promise<"saved" | "submitted" | "stopped" | "missing"> {
  return db.$transaction(async (tx) => {
    const attempt = await lockAttempt(tx, attemptId);
    if (!attempt || attempt.employeeId !== employeeId) return "missing" as const;
    if (attempt.status === "SUBMITTED") return "submitted" as const;
    if (attempt.status === "STOPPED") return "stopped" as const;
    await tx.assessmentAttempt.update({
      where: { id: attemptId },
      data: { draftAnswers: { ...readDraft(attempt.draftAnswers), ...answers }, draftSavedAt: new Date() },
    });
    return "saved" as const;
  }, PATIENT);
}

export type SubmitOutcome = { scorePercent: number; passed: boolean; already: boolean; courseId: string };

/**
 * Whatever the proctor service has stopped among these attempts is stopped here too: no more answers, no result.
 * Returns the ones it has stopped, with the reason. Asked before answers are taken in or another attempt begins,
 * so a phone that never passed the message on gains nothing.
 */
export async function settleStopped(attemptIds: string[]): Promise<Map<string, string>> {
  const reasons = await stoppedReasons(attemptIds);
  for (const [attemptId, reason] of reasons) {
    const marked = await db.$transaction(async (tx) => {
      const attempt = await lockAttempt(tx, attemptId);
      if (attempt?.status !== "IN_PROGRESS") return null;
      await tx.assessmentAttempt.update({ where: { id: attemptId }, data: { status: "STOPPED" } });
      return attempt;
    }, PATIENT);
    if (!marked) continue;
    const employee = await db.employee.findUnique({ where: { id: marked.employeeId }, select: { name: true, employeeCode: true } });
    await audit(null, "TEST_STOPPED", "AssessmentAttempt", attemptId, { reason, courseId: marked.assessment.courseId, ...employee });
  }
  return reasons;
}

/** Stopped, and no administrator has decided yet: the test may not be started again meanwhile. */
export const stoppedAndWaiting = { status: "STOPPED", submittedAt: null } satisfies Prisma.AssessmentAttemptWhereInput;

/**
 * Mark an attempt and close it. What the browser sends is laid over what was already saved, so answers
 * held only by one of the two still count. Submitting twice returns the first result.
 * A stopped attempt is refused, unless an administrator is accepting it (`accept`): then only what was saved
 * before the stop counts.
 */
export async function submitAttempt(attemptId: string, employeeId: string, sent: Draft, now = new Date(), accept = false): Promise<SubmitOutcome | "stopped" | null> {
  return db.$transaction(async (tx) => {
    const attempt = await lockAttempt(tx, attemptId);
    if (!attempt || attempt.employeeId !== employeeId) return null;
    const courseId = attempt.assessment.courseId;
    if (attempt.status === "SUBMITTED") return { scorePercent: attempt.scorePercent, passed: attempt.passed, already: true, courseId };
    if (attempt.status === "STOPPED" && (!accept || attempt.submittedAt)) return "stopped" as const;
    const offered = selectAttemptQuestions(
      attempt.assessment.questions,
      attempt.id,
      attempt.totalQuestions || attempt.assessment.questions.length,
      attempt.assessment.shuffleQuestions,
    );
    const result = scoreDraft(offered, { ...readDraft(attempt.draftAnswers), ...sent }, attempt.assessment.passPercentage);
    // An accepted one ended when it was stopped (its last save), not when somebody got round to it.
    const endedAt = accept ? attempt.draftSavedAt ?? attempt.startedAt : now;
    const elapsed = Math.max(0, Math.floor((endedAt.getTime() - attempt.startedAt.getTime()) / 1000));
    // One delete and one insert, not a query per question: quick even when many submit together.
    await tx.assessmentAnswer.deleteMany({ where: { attemptId } });
    await tx.assessmentAnswer.createMany({ data: result.answers.map((answer) => ({ attemptId, ...answer, timeSpentSeconds: 0 })) });
    await tx.assessmentAttempt.update({
      where: { id: attemptId },
      data: {
        status: "SUBMITTED", correctAnswers: result.correctAnswers, totalQuestions: result.totalQuestions,
        scorePercent: result.scorePercent, passed: result.passed, submittedAt: now,
        timeTakenSeconds: Math.min(elapsed, attempt.assessment.timeLimitSeconds),
        draftAnswers: Prisma.DbNull, draftSavedAt: null,
      },
    });
    return { scorePercent: result.scorePercent, passed: result.passed, already: false, courseId };
  }, PATIENT);
}

/**
 * The final gives one attempt, so a learner whose browser never managed to send it must not lose it. Once
 * their time (and a few minutes' grace) is over, an attempt with saved answers is submitted from them,
 * which is what the clock reaching zero promises. An attempt with nothing saved is left as it is.
 */
export async function submitExpiredFinals(now = new Date()): Promise<number> {
  const open = await db.assessmentAttempt.findMany({
    where: { status: "IN_PROGRESS", draftSavedAt: { not: null }, assessment: { kind: AssessmentKind.FINAL } },
    select: { id: true, employeeId: true, startedAt: true, assessment: { select: { timeLimitSeconds: true } } },
  });
  let submitted = 0;
  const due = open.filter((attempt) => pastSubmitting(attempt.startedAt, attempt.assessment.timeLimitSeconds, now));
  await settleStopped(due.map((attempt) => attempt.id));
  for (const attempt of due) {
    const outcome = await submitAttempt(attempt.id, attempt.employeeId, {}, now);
    if (!outcome || outcome === "stopped" || outcome.already) continue;
    submitted += 1;
    await audit(null, "ASSESSMENT_AUTO_SUBMITTED", "AssessmentAttempt", attempt.id, { courseId: outcome.courseId, scorePercent: outcome.scorePercent });
  }
  return submitted;
}
