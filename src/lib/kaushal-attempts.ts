/**
 * Running a Kaushal certification: dealing the questions, saving answers as they are given, marking Set A,
 * handing Set B to the AI. Shared by the web routes and the worker.
 *
 * Every step that changes an attempt takes the row's lock first, so a save, a submit and the worker's
 * clean-up can never cross each other, and submitting twice returns the first result.
 */
import { Prisma, type KaushalAttempt } from "@prisma/client";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { evaluateSetB, wordCount, type SetBAnswer, type SetBEvaluation } from "@/lib/kaushal-ai";
import {
  DEFAULT_MCQ_SECONDS, KAUSHAL_NAME, SET_A, cleanOption, isKaushalType, setAResult, summarize,
  type KaushalType, type Verdict,
} from "@/lib/kaushal-rules";
import { pickSetB, shuffled } from "@/lib/kaushal-set-b";
import { type CurrentSitting } from "@/lib/kaushal-sittings";
import { colourForPercent } from "@/lib/kaushal-scheme";
import {
  asArray, dealtOf, expiryOf, markSetA, readTextDraft, setBQuestionsOf,
  type DealtQuestion, type TextDraft,
} from "@/lib/kaushal-sitting";

import { readDraft, type Draft } from "@/lib/assessment-draft";

export * from "@/lib/kaushal-sitting";

/** A whole class can press Submit in the same minute: wait for a turn rather than give up after 2 seconds. */
const PATIENT = { maxWait: 15_000, timeout: 20_000 };


// ── Locking ────────────────────────────────────────────────────────────────

async function lockAttempt(tx: Prisma.TransactionClient, attemptId: string) {
  await tx.$executeRaw`SELECT 1 FROM "KaushalAttempt" WHERE "id" = ${attemptId} FOR UPDATE`;
  return tx.kaushalAttempt.findUnique({ where: { id: attemptId } });
}

const own = (attempt: KaushalAttempt | null, employeeId: string | null) => Boolean(attempt && (employeeId === null || attempt.employeeId === employeeId));

// ── Standing and starting ──────────────────────────────────────────────────

export type KaushalStanding = {
  type: KaushalType;
  courseTitle: string;
  /** Why the Kaushal Score Module is not open yet: what is left of the course module. Empty when it is open. */
  locked: string[];
  attempts: KaushalAttempt[];
  /** An attempt not yet closed, which the learner picks up again instead of starting another. */
  inProgress: KaushalAttempt | null;
  passed: KaushalAttempt | null;
  /** An attempt whose final score is Green (76.7%+, 23 of 30): Green is never retaken. */
  green: KaushalAttempt | null;
  /** Nothing stands in the way of an attempt. */
  eligible: boolean;
  /**
   * Kept for the pages: always null since 2027-01-01, when proctoring replaced supervised sittings (Dr Bhoon).
   * The sitting tables stay, with their history.
   */
  sitting: CurrentSitting | null;
  /** The test may be taken (or carried on) now: always, now that it is proctored rather than supervised. */
  released: boolean;
  /** A new attempt may be started now. */
  canStart: boolean;
  /** Not open and nothing left to do but ask HR. */
  usedUp: boolean;
  bankSize: number;
};

export function isPassed(attempt: KaushalAttempt) {
  return summarize(summaryRow(attempt)).verdict === "pass";
}

export function isGreen(attempt: KaushalAttempt) {
  const final = summarize(summaryRow(attempt)).final;
  return final !== null && colourForPercent(final) === "GREEN";
}

export function summaryRow(attempt: Pick<KaushalAttempt, "status" | "setAResult" | "evaluation" | "evalStatus">) {
  return {
    finished: attempt.status === "SUBMITTED",
    partA: (attempt.setAResult as { score: number; total: number } | null) ?? null,
    evaluation: (attempt.evaluation as { points: number; max: number } | null) ?? null,
    evalStatus: attempt.evalStatus,
  };
}

export async function kaushalStanding(employeeId: string, courseId: string): Promise<KaushalStanding | null> {
  const enrollment = await db.enrollment.findUnique({
    where: { employeeId_courseId: { employeeId, courseId } },
    include: { course: { select: { title: true, kaushalType: true, status: true } } },
  });
  if (!enrollment || enrollment.course.status !== "PUBLISHED" || !isKaushalType(enrollment.course.kaushalType)) return null;
  const type = enrollment.course.kaushalType;
  // Loaded here, not at the top: the certificate code is server-only, and the worker imports this file too.
  const { courseModuleStatus } = await import("@/lib/certificate-record");
  const [attempts, bankSize, module] = await Promise.all([
    db.kaushalAttempt.findMany({ where: { enrollmentId: enrollment.id }, orderBy: { attemptNumber: "asc" } }),
    db.kaushalQuestion.count({ where: { type } }),
    courseModuleStatus(employeeId, courseId),
  ]);
  const inProgress = attempts.find((a) => a.status !== "SUBMITTED") ?? null;
  const passed = attempts.find(isPassed) ?? null;
  const green = attempts.find(isGreen) ?? null;
  const used = attempts.length >= enrollment.kaushalAttemptsAllowed;
  // Set B is scored a minute or so after it is handed in: until then there is nothing to ask HR for, and nothing to start.
  const scoring = attempts.some((a) => a.status === "SUBMITTED" && (a.evalStatus === "queued" || a.evalStatus === "running"));
  // Passing (Set B 60%+) gives the certificate; only Green (final 76.7%+) ends the tests: Yellow may try again.
  const eligible = module.ready && !inProgress && !green && !used && !scoring && bankSize > 0;
  return {
    type, courseTitle: enrollment.course.title, locked: module.ready ? [] : module.missing, attempts, inProgress, passed, green,
    eligible, sitting: null, released: true,
    canStart: eligible,
    usedUp: module.ready && !inProgress && !green && used && !scoring,
    bankSize,
  };
}

export type StartOutcome = { attemptId: string } | { error: string };

/** Open a sitting: deal the Set A questions and keep them on the attempt. Picks up an unfinished one rather than starting another. */
export async function startKaushalAttempt(employeeId: string, courseId: string): Promise<StartOutcome> {
  const standing = await kaushalStanding(employeeId, courseId);
  if (!standing) return { error: "This course does not have a Kaushal Score Module." };
  if (standing.inProgress) return { attemptId: standing.inProgress.id };
  if (standing.locked.length) return { error: "Finish the course module first." };
  if (standing.green) return { error: "You are already Green in this function." };
  if (standing.usedUp) return { error: "You have used your attempt. A new one opens 30 days after your last test." };
  if (!standing.bankSize) return { error: "Set A questions have not been loaded for this assessment yet. Please contact HR." };

  const [enrollment, employee, bank] = await Promise.all([
    db.enrollment.findUniqueOrThrow({ where: { employeeId_courseId: { employeeId, courseId } } }),
    db.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { name: true, employeeCode: true } }),
    db.kaushalQuestion.findMany({ where: { type: standing.type } }),
  ]);
  // Drawn once and kept on the attempt: a refresh shows the same questions, not a fresh (perhaps easier) draw,
  // and every question dealt counts, so one left unanswered is wrong, not missing from the total.
  const dealt: DealtQuestion[] = shuffled(bank).slice(0, SET_A.questions).map((q) => ({
    id: q.id,
    question: q.question,
    options: { A: q.optionA, B: q.optionB, C: q.optionC, D: q.optionD },
    correct: cleanOption(q.correctOption),
    timeSeconds: q.timeSeconds || DEFAULT_MCQ_SECONDS,
  }));
  try {
    const attempt = await db.kaushalAttempt.create({
      data: {
        type: standing.type, employeeId, courseId, enrollmentId: enrollment.id,
        attemptNumber: standing.attempts.length + 1,
        candidateName: employee.name, employeeCode: employee.employeeCode,
        setAQuestions: dealt as unknown as Prisma.InputJsonValue,
      },
    });
    return { attemptId: attempt.id };
  } catch (error) {
    // Two clicks at once read the same count; the unique key lets one through, and the other is sent to it.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await db.kaushalAttempt.findFirst({ where: { enrollmentId: enrollment.id, status: { not: "SUBMITTED" } }, orderBy: { startedAt: "desc" } });
      if (existing) return { attemptId: existing.id };
    }
    throw error;
  }
}

/**
 * Whether an attempt already begun may be opened now: only inside a sitting its supervisor has released. Set B with
 * its clock already running is let through, so a reload in the last minutes does not shut someone out.
 */
export async function mayContinue(attempt: Pick<KaushalAttempt, "id" | "enrollmentId" | "setBStartedAt">, now = new Date()): Promise<boolean> {
  // Proctored, not supervised (2027-01-01): an open attempt may always be carried on. Its clocks still close it.
  void now;
  const row = await db.kaushalAttempt.findUnique({ where: { id: attempt.id }, select: { status: true } });
  return Boolean(row && row.status !== "SUBMITTED");
}

// ── Set A ──────────────────────────────────────────────────────────────────

export type Saved = "saved" | "submitted" | "missing" | "wrong_step";

/** Keep the Set A answers picked so far. They are added to what is already saved, never replacing it wholesale. */
export async function saveSetADraft(attemptId: string, employeeId: string, answers: Draft): Promise<Saved> {
  return db.$transaction(async (tx) => {
    const attempt = await lockAttempt(tx, attemptId);
    if (!attempt || !own(attempt, employeeId)) return "missing" as const;
    if (attempt.status !== "SET_A") return attempt.status === "SUBMITTED" ? "submitted" as const : "wrong_step" as const;
    await tx.kaushalAttempt.update({ where: { id: attemptId }, data: { setADraft: { ...readDraft(attempt.setADraft), ...answers }, setADraftSavedAt: new Date() } });
    return "saved" as const;
  }, PATIENT);
}

export type SetAOutcome = { percent: number; score: number; total: number; qualified: boolean; already: boolean };

/**
 * Mark Set A and move on. At or above the pass mark Set B opens (its ten questions are dealt now, its clock starts
 * when the learner presses Start); below it the attempt ends here and HR can allow a retest.
 */
export async function submitSetA(attemptId: string, employeeId: string | null, sent: Draft, now = new Date()): Promise<SetAOutcome | null> {
  return db.$transaction(async (tx) => {
    const attempt = await lockAttempt(tx, attemptId);
    if (!attempt || !own(attempt, employeeId)) return null;
    const existing = setAResult(attempt.setAResult as { score: number; total: number } | null);
    if (existing && attempt.setASubmittedAt) return { percent: existing.percent, score: existing.score, total: existing.total, qualified: existing.pass, already: true };
    if (attempt.status !== "SET_A") return null;

    const marked = markSetA(dealtOf(attempt), { ...readDraft(attempt.setADraft), ...sent });
    const result = setAResult(marked)!;
    // HR's uploaded Set B bank, if there is one; otherwise the built-in list is dealt from.
    const uploaded = result.pass
      ? (await tx.kaushalSetBQuestion.findMany({ where: { type: attempt.type }, select: { question: true, group: true } })).map((row) => ({ text: row.question, group: row.group ?? undefined }))
      : [];
    await tx.kaushalAttempt.update({
      where: { id: attemptId },
      data: result.pass
        ? { status: "SET_B", setAResult: marked as unknown as Prisma.InputJsonValue, setASubmittedAt: now, setBQuestions: pickSetB(attempt.type as KaushalType, Math.random, uploaded), setADraft: Prisma.DbNull, setADraftSavedAt: null }
        : { status: "SUBMITTED", setAResult: marked as unknown as Prisma.InputJsonValue, setASubmittedAt: now, submittedAt: now, setADraft: Prisma.DbNull, setADraftSavedAt: null },
    });
    return { percent: result.percent, score: result.score, total: result.total, qualified: result.pass, already: false };
  }, PATIENT);
}

// ── Set B ──────────────────────────────────────────────────────────────────

/** Set B's clock starts when the learner presses Start, and only once. */
export async function startSetB(attemptId: string, employeeId: string, now = new Date()): Promise<{ startedAt: Date; questions: string[] } | null> {
  return db.$transaction(async (tx) => {
    const attempt = await lockAttempt(tx, attemptId);
    if (!attempt || !own(attempt, employeeId) || attempt.status !== "SET_B") return null;
    const questions = setBQuestionsOf(attempt);
    if (attempt.setBStartedAt) return { startedAt: attempt.setBStartedAt, questions };
    await tx.kaushalAttempt.update({ where: { id: attemptId }, data: { setBStartedAt: now } });
    return { startedAt: now, questions };
  }, PATIENT);
}

export async function saveSetBDraft(attemptId: string, employeeId: string, answers: TextDraft): Promise<Saved> {
  return db.$transaction(async (tx) => {
    const attempt = await lockAttempt(tx, attemptId);
    if (!attempt || !own(attempt, employeeId)) return "missing" as const;
    if (attempt.status !== "SET_B" || !attempt.setBStartedAt) return attempt.status === "SUBMITTED" ? "submitted" as const : "wrong_step" as const;
    await tx.kaushalAttempt.update({ where: { id: attemptId }, data: { setBDraft: { ...readTextDraft(attempt.setBDraft), ...answers }, setBDraftSavedAt: new Date() } });
    return "saved" as const;
  }, PATIENT);
}

/** Hand Set B in and queue it for scoring. What the browser sends is laid over what was already saved. */
export async function submitSetB(attemptId: string, employeeId: string | null, sent: TextDraft, now = new Date()): Promise<{ already: boolean } | null> {
  return db.$transaction(async (tx) => {
    const attempt = await lockAttempt(tx, attemptId);
    if (!attempt || !own(attempt, employeeId)) return null;
    if (attempt.status === "SUBMITTED") return attempt.setBAnswers ? { already: true } : null;
    if (attempt.status !== "SET_B") return null;
    const questions = setBQuestionsOf(attempt);
    const merged = { ...readTextDraft(attempt.setBDraft, questions.length), ...readTextDraft(sent, questions.length) };
    const answers: SetBAnswer[] = questions.map((question, i) => ({ question, answer: (merged[String(i)] ?? "").trim() }));
    await tx.kaushalAttempt.update({
      where: { id: attemptId },
      data: {
        status: "SUBMITTED", submittedAt: now, setBAnswers: answers as unknown as Prisma.InputJsonValue,
        setBDraft: Prisma.DbNull, setBDraftSavedAt: null, evalStatus: "queued", evalError: null,
      },
    });
    return { already: false };
  }, PATIENT);
}

// ── Scoring Set B ──────────────────────────────────────────────────────────

const STUCK_MINUTES = 10;

/** Score one submitted Set B. Never throws: a failure is stored on the attempt, where HR can retry it. */
export async function scoreSetB(attemptId: string, evaluate: typeof evaluateSetB = evaluateSetB): Promise<"done" | "failed" | "skipped"> {
  const stuck = new Date(Date.now() - STUCK_MINUTES * 60_000);
  // Claim it: queued, or running for so long that the process doing it must have died.
  const claimed = await db.kaushalAttempt.updateMany({
    where: { id: attemptId, status: "SUBMITTED", OR: [{ evalStatus: "queued" }, { evalStatus: "running", evalStartedAt: { lt: stuck } }] },
    data: { evalStatus: "running", evalStartedAt: new Date(), evalError: null },
  });
  if (!claimed.count) return "skipped";
  const attempt = await db.kaushalAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt) return "skipped";
  try {
    const answers = asArray<SetBAnswer>(attempt.setBAnswers);
    const result: SetBEvaluation = await evaluate(attempt.type as KaushalType, answers);
    await db.kaushalAttempt.update({
      where: { id: attemptId },
      data: { evaluation: result as unknown as Prisma.InputJsonValue, evalStatus: "done", evaluatedAt: new Date() },
    });
    return "done";
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scoring failed";
    console.error(`Kaushal Set B scoring failed for ${attemptId}:`, message);
    await db.kaushalAttempt.update({ where: { id: attemptId }, data: { evalStatus: "failed", evalError: message.slice(0, 500) } });
    return "failed";
  }
}

/** HR presses Re-evaluate: score it again from the stored answers. */
export async function requeueScoring(attemptId: string): Promise<boolean> {
  const attempt = await db.kaushalAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt || attempt.status !== "SUBMITTED" || !asArray(attempt.setBAnswers).length) return false;
  await db.kaushalAttempt.update({ where: { id: attemptId }, data: { evalStatus: "queued", evalError: null } });
  return true;
}

// ── Proctoring ─────────────────────────────────────────────────────────────

/**
 * The proctor service stopped this test for breaking the rules: close it with no result (whatever was answered is
 * not marked). It counts as an attempt used; the automation opens a new one 30 days later.
 */
export async function closeStoppedAttempt(attemptId: string, reason: string, now = new Date()): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const attempt = await lockAttempt(tx, attemptId);
    if (!attempt || attempt.status === "SUBMITTED") return false;
    await tx.kaushalAttempt.update({
      where: { id: attemptId },
      data: {
        status: "SUBMITTED", submittedAt: now, proctorStoppedAt: now, proctorStopReason: reason.slice(0, 300),
        setADraft: Prisma.DbNull, setADraftSavedAt: null, setBDraft: Prisma.DbNull, setBDraftSavedAt: null,
      },
    });
    await audit(null, "KAUSHAL_STOPPED_BY_PROCTOR", "KaushalAttempt", attemptId, { reason });
    return true;
  }, PATIENT);
}

// ── Worker ─────────────────────────────────────────────────────────────────

/**
 * One pass of the worker's housekeeping: score what is queued (an interrupted run or a restart leaves some),
 * and close attempts whose time ran out with no browser left to send them, from what was saved.
 */
export async function runKaushalTick(now = new Date()): Promise<{ scored: number; closed: number }> {
  const queued = await db.kaushalAttempt.findMany({
    where: { status: "SUBMITTED", OR: [{ evalStatus: "queued" }, { evalStatus: "running", evalStartedAt: { lt: new Date(now.getTime() - STUCK_MINUTES * 60_000) } }] },
    orderBy: { submittedAt: "asc" }, take: 10, select: { id: true },
  });
  let scored = 0;
  for (const { id } of queued) if ((await scoreSetB(id)) === "done") scored += 1;

  const open = await db.kaushalAttempt.findMany({ where: { status: { not: "SUBMITTED" }, legacyCode: null } });
  let closed = 0;
  for (const attempt of open) {
    const expires = expiryOf(attempt);
    if (!expires || expires > now) continue;
    if (attempt.status === "SET_A") {
      const outcome = await submitSetA(attempt.id, null, {}, now);
      if (outcome && !outcome.already) { closed += 1; await audit(null, "KAUSHAL_SET_A_AUTO_SUBMITTED", "KaushalAttempt", attempt.id, { percent: outcome.percent }); }
      // Set B opened by this very close has its own clock, from its Start.
    } else {
      const outcome = await submitSetB(attempt.id, null, {}, now);
      if (outcome && !outcome.already) { closed += 1; await audit(null, "KAUSHAL_SET_B_AUTO_SUBMITTED", "KaushalAttempt", attempt.id, {}); }
    }
  }
  return { scored, closed };
}

// ── For the pages ──────────────────────────────────────────────────────────

export type AttemptView = ReturnType<typeof viewOf>;

/** One attempt as a learner or HR sees it. */
export function viewOf(attempt: KaushalAttempt) {
  const s = summarize(summaryRow(attempt));
  const answered = asArray<SetBAnswer>(attempt.setBAnswers).filter((x) => wordCount(x.answer) > 0).length;
  return {
    id: attempt.id, type: attempt.type, name: KAUSHAL_NAME[attempt.type as KaushalType] ?? attempt.type,
    status: attempt.status, verdict: (attempt.proctorStoppedAt ? "stopped" : s.verdict) as Verdict, setA: s.setA, setB: s.setB, final: attempt.proctorStoppedAt ? null : s.final, answeredSetB: answered,
    takenAt: attempt.submittedAt ?? attempt.startedAt, evalError: attempt.evalError,
  };
}
