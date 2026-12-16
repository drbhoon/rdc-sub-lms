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
  type KaushalType,
} from "@/lib/kaushal-rules";
import { pickSetB, shuffled } from "@/lib/kaushal-set-b";
import { allows, currentSitting, linkAttempt, type CurrentSitting } from "@/lib/kaushal-sittings";
import {
  asArray, dealtOf, expiryOf, markSetA, readTextDraft, setBQuestionsOf,
  type DealtQuestion, type TextDraft,
} from "@/lib/kaushal-sitting";

import { readDraft, type Draft } from "@/lib/assessment-draft";

export * from "@/lib/kaushal-sitting";

/** A whole class can press Submit in the same minute: wait for a turn rather than give up after 2 seconds. */
const PATIENT = { maxWait: 15_000, timeout: 20_000 };

/** Set B runs 20 minutes. */
const SET_B_GRACE_MS = 25 * 60_000;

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
  /** Nothing stands in the way of an attempt except, perhaps, the supervised sitting. */
  eligible: boolean;
  /** The supervised sitting scheduled for this learner, if any. */
  sitting: CurrentSitting | null;
  /** The supervising manager has released the test: it may be taken (or carried on) now. */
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
  const [attempts, bankSize, module, sitting] = await Promise.all([
    db.kaushalAttempt.findMany({ where: { enrollmentId: enrollment.id }, orderBy: { attemptNumber: "asc" } }),
    db.kaushalQuestion.count({ where: { type } }),
    courseModuleStatus(employeeId, courseId),
    currentSitting(enrollment.id),
  ]);
  const inProgress = attempts.find((a) => a.status !== "SUBMITTED") ?? null;
  const passed = attempts.find(isPassed) ?? null;
  const used = attempts.length >= enrollment.kaushalAttemptsAllowed;
  // Set B is scored a minute or so after it is handed in: until then there is nothing to ask HR for, and nothing to start.
  const scoring = attempts.some((a) => a.status === "SUBMITTED" && (a.evalStatus === "queued" || a.evalStatus === "running"));
  const eligible = module.ready && !inProgress && !passed && !used && !scoring && bankSize > 0;
  const released = allows(sitting, inProgress?.id ?? null);
  return {
    type, courseTitle: enrollment.course.title, locked: module.ready ? [] : module.missing, attempts, inProgress, passed,
    eligible, sitting, released,
    canStart: eligible && released,
    usedUp: module.ready && !inProgress && !passed && used && !scoring,
    bankSize,
  };
}

export type StartOutcome = { attemptId: string } | { error: string };

/** Open a sitting: deal the Set A questions and keep them on the attempt. Picks up an unfinished one rather than starting another. */
export async function startKaushalAttempt(employeeId: string, courseId: string): Promise<StartOutcome> {
  const standing = await kaushalStanding(employeeId, courseId);
  if (!standing) return { error: "This course does not have a Kaushal Score Module." };
  const locked = "This test is taken under supervision. It opens when your supervising manager starts it for you.";
  if (standing.inProgress) {
    if (!standing.released) return { error: locked };
    await linkAttempt(standing.sitting!.id, standing.inProgress.id);
    return { attemptId: standing.inProgress.id };
  }
  if (standing.locked.length) return { error: "Finish the course module first." };
  if (standing.passed) return { error: "You have already passed this certification." };
  if (standing.usedUp) return { error: "You have used your attempt. Please ask HR to allow another." };
  if (!standing.bankSize) return { error: "Set A questions have not been loaded for this assessment yet. Please contact HR." };
  if (!standing.released) return { error: locked };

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
    await linkAttempt(standing.sitting!.id, attempt.id);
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
  if (attempt.setBStartedAt && now.getTime() - attempt.setBStartedAt.getTime() < SET_B_GRACE_MS) return true;
  if (!attempt.enrollmentId) return false;
  return allows(await currentSitting(attempt.enrollmentId, now), attempt.id);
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
    status: attempt.status, verdict: s.verdict, setA: s.setA, setB: s.setB, final: s.final, answeredSetB: answered,
    takenAt: attempt.submittedAt ?? attempt.startedAt, evalError: attempt.evalError,
  };
}
