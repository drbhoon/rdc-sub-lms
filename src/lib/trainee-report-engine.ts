/**
 * What happens to a monthly report cycle without anyone pressing a button:
 *
 *   collecting  trainees upload until the last date; one reminder 2 days before
 *   evaluating  after the last date: text extracted, copy/repeat flags found, each report scored by the AI
 *   reviewing   supervisors are e-mailed their link; one reminder 2 days before their deadline. Late uploads (HR
 *               reopened a trainee, or HR uploaded on their behalf) are evaluated as they arrive.
 *
 * Results go to trainees only when HR presses "Send results".
 *
 * The worker ticks every minute and the web app does the same work when HR presses a button, so nothing here may assume
 * it runs alone. Every step is idempotent and stamped in the database; a cycle or a report is CLAIMED with an update that
 * only one caller can win, and a claim that goes quiet (the app restarted) is taken over after a while.
 */
import { Prisma, type ReportAssignment, type ReportCycle } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { evaluateReport, judgeOverlap } from "@/lib/trainee-report-ai";
import { extractText } from "@/lib/trainee-report-extract";
import { sendResults, sendSupervisorNotice, sendTraineeInvite } from "@/lib/trainee-report-mail";
import { reportPdf } from "@/lib/trainee-report-render";
import { canUpload, isTrack, type FlagOther, type ReportFlag, type Track } from "@/lib/trainee-report-rules";
import { findOverlaps } from "@/lib/trainee-report-similarity";

const DAY = 24 * 60 * 60 * 1000;
const MINUTE = 60 * 1000;
/** A claim not refreshed for this long belongs to a process that is gone. */
const CYCLE_STALE = 5 * MINUTE;
const REPORT_STALE = 10 * MINUTE;

const log = (...args: unknown[]) => console.log("[trainee-reports]", ...args);

const base = () => env.APP_URL.replace(/\/$/, "");
export const traineeLink = (token: string) => `${base()}/report/${token}`;
export const supervisorLink = (token: string) => `${base()}/review/${token}`;

const trackOf = (cycle: ReportCycle): Track => (isTrack(cycle.track) ? cycle.track : "ops");

// ── Invites ────────────────────────────────────────────────────────────────

/** Sends every trainee link in the cycle that has not gone out yet. */
export async function sendInvites(cycleId: string, { onlyIds }: { onlyIds?: string[] } = {}) {
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) return { sent: 0, failed: 0 };
  const rows = await db.reportAssignment.findMany({
    where: { cycleId, invitedAt: null, ...(onlyIds ? { id: { in: onlyIds } } : {}) },
    orderBy: { traineeName: "asc" },
  });
  let sent = 0;
  let failed = 0;
  for (const a of rows) {
    const result = await sendTraineeInvite({ a, cycle, link: traineeLink(a.token) });
    if (result.ok) {
      sent += 1;
      await db.reportAssignment.update({ where: { id: a.id }, data: { invitedAt: new Date(), inviteError: null } });
    } else {
      failed += 1;
      await db.reportAssignment.update({ where: { id: a.id }, data: { inviteError: result.error } });
    }
  }
  if (rows.length) log(`cycle ${cycleId}: invites sent ${sent}, failed ${failed}`);
  return { sent, failed };
}

/** One trainee e-mail (invite, reopen) sent now, with the outcome recorded. */
export async function sendTraineeInviteFor(a: ReportAssignment, cycle: ReportCycle, kind: "invite" | "reopen") {
  const result = await sendTraineeInvite({ a, cycle, link: traineeLink(a.token), kind });
  await db.reportAssignment.update({
    where: { id: a.id },
    data: result.ok ? { invitedAt: a.invitedAt ?? new Date(), inviteError: null } : { inviteError: result.error },
  });
  return result;
}

// ── Text, flags, scores ────────────────────────────────────────────────────

/** Reads the text of every submitted report in the cycle that has none yet. */
async function extractMissing(cycleId: string, onlyId?: string) {
  const rows = await db.reportAssignment.findMany({
    where: { cycleId, submittedAt: { not: null }, reportText: null, ...(onlyId ? { id: onlyId } : {}) },
    select: { id: true, fileData: true, fileMime: true },
  });
  for (const a of rows) {
    try {
      if (!a.fileData || !a.fileMime) throw new Error("no file stored");
      const { text, source } = await extractText({ fileData: a.fileData, mime: a.fileMime });
      await db.reportAssignment.update({ where: { id: a.id }, data: { reportText: text, textSource: source } });
    } catch (error) {
      // An unreadable file still gets scored (the AI reads it visually); it just cannot be compared.
      log(`assignment ${a.id}: text extraction failed — ${error instanceof Error ? error.message : error}`);
      await db.reportAssignment.update({ where: { id: a.id }, data: { reportText: "", textSource: "none" } });
    }
  }
}

type Corpus = { id: string; cycleId: string; traineeCode: string; traineeName: string; reportText: string | null; cycle: { periodLabel: string } };
const labelOf = (r: Corpus) => `${r.traineeName} (${r.traineeCode}), ${r.cycle.periodLabel}`;

/**
 * Recomputes the copy/repeat flags for every report in the cycle.
 *
 * Compared against: every other report in this cycle, and every report of the same track from earlier cycles. A junior
 * copying a senior's old report is as much a copy as two juniors sharing one this month.
 */
export async function refreshFlags(cycle: ReportCycle) {
  const corpus: Corpus[] = (await db.reportAssignment.findMany({
    where: { submittedAt: { not: null }, cycle: { track: cycle.track, createdAt: { lte: cycle.createdAt } } },
    select: { id: true, cycleId: true, traineeCode: true, traineeName: true, reportText: true, cycle: { select: { periodLabel: true } } },
  })).filter((r) => (r.reportText ?? "") !== "");
  const byId = new Map(corpus.map((r) => [r.id, r]));
  const subjects = corpus.filter((r) => r.cycleId === cycle.id);
  const docs = (list: Corpus[]) => list.map((r) => ({ id: r.id, owner: r.traineeCode, text: r.reportText ?? "" }));
  const candidates = findOverlaps(docs(subjects), docs(corpus));

  const cached = await db.reportOverlapJudgement.findMany({ where: { subjectId: { in: subjects.map((s) => s.id) } } });
  const judged = new Map(cached.map((j) => [`${j.subjectId}:${j.otherId}`, j]));

  const flags = new Map<string, ReportFlag[]>(subjects.map((s) => [s.id, []]));
  for (const c of candidates) {
    const subject = byId.get(c.subjectId)!;
    const other = byId.get(c.otherId)!;
    const fingerprint = `${c.share}|${c.longestRunWords}`;
    const key = `${c.subjectId}:${c.otherId}`;
    let verdict: string;
    let explanation: string;
    const prior = judged.get(key);
    if (prior && prior.fingerprint === fingerprint) {
      verdict = prior.verdict;
      explanation = prior.explanation ?? "";
    } else {
      try {
        ({ verdict, explanation } = await judgeOverlap(c, { subject: labelOf(subject), other: labelOf(other) }));
        await db.reportOverlapJudgement.upsert({
          where: { subjectId_otherId: { subjectId: c.subjectId, otherId: c.otherId } },
          create: { subjectId: c.subjectId, otherId: c.otherId, fingerprint, verdict, explanation },
          update: { fingerprint, verdict, explanation, judgedAt: new Date() },
        });
      } catch (error) {
        // Not stored, so the next refresh asks again. Meanwhile HR sees the flag: a measured overlap is not hidden because the AI was busy.
        log(`overlap ${key}: AI check failed — ${error instanceof Error ? error.message : error}`);
        verdict = "unverified";
        explanation = `Measured overlap of ${c.share}%. The AI check could not run; please compare the two reports.`;
      }
    }
    if (verdict === "template" || verdict === "coincidental") continue;
    const otherInfo: FlagOther = {
      assignment_id: other.id, cycle_id: other.cycleId, trainee_code: other.traineeCode, trainee_name: other.traineeName,
      period_label: other.cycle.periodLabel, same_cycle: other.cycleId === cycle.id,
    };
    flags.get(c.subjectId)!.push({
      kind: c.kind, severity: c.severity, share: c.share, longest_run_words: c.longestRunWords, verdict, explanation, passages: c.passages, other: otherInfo,
    });
  }

  for (const [id, list] of flags) {
    list.sort((x, y) => y.share - x.share);
    await db.reportAssignment.update({ where: { id }, data: { flags: list as unknown as Prisma.InputJsonValue, flagsCheckedAt: new Date() } });
  }
  return candidates.length;
}

/** Scores one report with the AI and stores the result. Returns false when it could not, or when another process has it. */
export async function evaluateAssignment(cycle: ReportCycle, id: string) {
  const claimed = await db.reportAssignment.updateMany({
    where: {
      id, submittedAt: { not: null },
      OR: [{ evalStatus: { in: ["pending", "failed"] } }, { evalStatus: "running", evalStartedAt: { lt: new Date(Date.now() - REPORT_STALE) } }],
    },
    data: { evalStatus: "running", evalStartedAt: new Date(), evalError: null },
  });
  if (!claimed.count) return false;
  const a = await db.reportAssignment.findUnique({ where: { id }, select: { fileData: true, fileMime: true, reportText: true } });
  if (!a) return false;
  try {
    const result = await evaluateReport(trackOf(cycle), { fileData: a.fileData, mime: a.fileMime, text: a.reportText });
    await db.reportAssignment.update({
      where: { id },
      data: { aiResult: result as unknown as Prisma.InputJsonValue, aiPercent: result.percent, aiPoints: result.points, evalStatus: "done", evalError: null, evaluatedAt: new Date() },
    });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(`assignment ${id}: evaluation failed — ${message}`);
    await db.reportAssignment.update({ where: { id }, data: { evalStatus: "failed", evalError: message.slice(0, 500) } });
    return false;
  }
}

// ── The cycle-level run ────────────────────────────────────────────────────

/**
 * Takes a cycle for evaluation, or returns null when it is not ready or another process is already on it. Done before the
 * work starts so that HR's screen shows "evaluating" at once and the worker leaves it alone.
 */
export async function claimCycle(cycleId: string): Promise<ReportCycle | null> {
  const now = new Date();
  const claimed = await db.reportCycle.updateMany({
    where: {
      id: cycleId,
      OR: [{ status: "collecting" }, { status: "evaluating", OR: [{ evalHeartbeatAt: null }, { evalHeartbeatAt: { lt: new Date(now.getTime() - CYCLE_STALE) } }] }],
    },
    data: { status: "evaluating", evalHeartbeatAt: now },
  });
  if (!claimed.count) return null;
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId } });
  if (cycle && !cycle.evalStartedAt) return db.reportCycle.update({ where: { id: cycleId }, data: { evalStartedAt: now } });
  return cycle;
}

/** The work of an evaluation for a cycle already claimed: text, flags, every score, then the supervisors are told. */
export async function runCycleEvaluation(cycle: ReportCycle) {
  const beat = () => db.reportCycle.update({ where: { id: cycle.id }, data: { evalHeartbeatAt: new Date() } });
  log(`cycle ${cycle.id}: evaluating`);
  await extractMissing(cycle.id);
  await beat();
  await refreshFlags(cycle);
  await beat();
  const todo = await db.reportAssignment.findMany({ where: { cycleId: cycle.id, submittedAt: { not: null }, evalStatus: { not: "done" } }, select: { id: true }, orderBy: { id: "asc" } });
  for (const { id } of todo) {
    await evaluateAssignment(cycle, id);
    await beat();
  }
  await db.reportCycle.update({ where: { id: cycle.id }, data: { status: "reviewing", evaluatedAt: new Date() } });
  log(`cycle ${cycle.id}: evaluated ${todo.length} report(s)`);
  await notifySupervisors(cycle.id);
}

/** Claim and run, for the worker. */
export async function evaluateCycle(cycleId: string) {
  const cycle = await claimCycle(cycleId);
  if (!cycle) return { started: false };
  await runCycleEvaluation(cycle);
  return { started: true };
}

const late = new Set<string>();

/**
 * A report that arrived after the cycle was evaluated: a reopened trainee, or HR uploading on their behalf. Flags are
 * recomputed for the whole cycle (the newcomer may match someone already evaluated), then the one report is scored, and
 * its supervisor told if they have not heard yet.
 */
export async function processLate(assignmentId: string) {
  if (late.has(assignmentId)) return;
  late.add(assignmentId);
  try {
    const row = await db.reportAssignment.findFirst({
      where: { id: assignmentId, submittedAt: { not: null }, cycle: { status: "reviewing" } },
      include: { cycle: true },
    });
    if (!row) return;
    await extractMissing(row.cycleId, assignmentId);
    await refreshFlags(row.cycle);
    await evaluateAssignment(row.cycle, assignmentId);
    await notifySupervisors(row.cycleId);
  } finally {
    late.delete(assignmentId);
  }
}

// ── Supervisors ────────────────────────────────────────────────────────────

/** First notice to each supervisor who has at least one evaluated report. */
export async function notifySupervisors(cycleId: string) {
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) return;
  const sups = await db.reportSupervisor.findMany({ where: { cycleId, notifiedAt: null } });
  for (const sup of sups) {
    const trainees = await db.reportAssignment.findMany({
      where: { cycleId, supervisorCode: sup.supervisorCode, evalStatus: "done" },
      select: { traineeName: true, traineeCode: true, traineeLocation: true }, orderBy: { traineeName: "asc" },
    });
    if (!trainees.length) continue;
    const result = await sendSupervisorNotice({ sup, cycle, trainees, link: supervisorLink(sup.token) });
    await db.reportSupervisor.update({ where: { id: sup.id }, data: result.ok ? { notifiedAt: new Date(), notifyError: null } : { notifyError: result.error } });
  }
}

const unrated = (cycleId: string, supervisorCode: string) => db.reportAssignment.findMany({
  where: { cycleId, supervisorCode, evalStatus: "done", supervisorRating: null },
  select: { traineeName: true, traineeCode: true, traineeLocation: true }, orderBy: { traineeName: "asc" },
});

/**
 * Reminder to supervisors with evaluated reports they have not yet rated. `cc`: the HR person who pressed "Remind now"
 * gets a copy of each mail; the automatic reminder has nobody to copy.
 */
export async function remindSupervisors(cycleId: string, { automatic = false, cc }: { automatic?: boolean; cc?: string } = {}) {
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) return { sent: 0, copiedTo: null };
  // The automatic reminder skips anyone whose first notice is under a day old; "Remind now" reaches everyone with something outstanding.
  const sups = await db.reportSupervisor.findMany({
    where: { cycleId, notifiedAt: automatic ? { not: null, lte: new Date(Date.now() - DAY) } : { not: null } },
  });
  let sent = 0;
  for (const sup of sups) {
    const trainees = await unrated(cycleId, sup.supervisorCode);
    if (!trainees.length) continue;
    const result = await sendSupervisorNotice({ sup, cycle, trainees, link: supervisorLink(sup.token), kind: "reminder", cc });
    if (result.ok) { sent += 1; await db.reportSupervisor.update({ where: { id: sup.id }, data: { remindedAt: new Date() } }); }
    else await db.reportSupervisor.update({ where: { id: sup.id }, data: { notifyError: result.error } });
  }
  await db.reportCycle.update({ where: { id: cycleId }, data: { supervisorsRemindedAt: new Date() } });
  return { sent, copiedTo: cc ?? null };
}

/**
 * Reminder to ONE supervisor, from the row on HR's screen. Their mail lists every report of theirs still unrated in the
 * cycle, as the bulk reminder's does: one link covers them all.
 *
 * Deliberately leaves the cycle's supervisorsRemindedAt alone: that stamp is what stops the automatic reminder, and
 * nudging one late supervisor must not cancel it for everyone else.
 */
export async function remindSupervisor(cycleId: string, supervisorCode: string, { cc }: { cc?: string } = {}): Promise<{ sent: true; pending: number; email: string; copiedTo: string | null } | { sent: false; error: string }> {
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId } });
  const sup = await db.reportSupervisor.findUnique({ where: { cycleId_supervisorCode: { cycleId, supervisorCode } } });
  if (!cycle || !sup) return { sent: false, error: "This supervisor has no link in this cycle." };
  const trainees = await unrated(cycleId, supervisorCode);
  if (!trainees.length) return { sent: false, error: `${sup.supervisorName} has nothing left to rate.` };
  const result = await sendSupervisorNotice({ sup, cycle, trainees, link: supervisorLink(sup.token), kind: "reminder", cc });
  if (!result.ok) {
    await db.reportSupervisor.update({ where: { id: sup.id }, data: { notifyError: result.error } });
    return { sent: false, error: result.error };
  }
  await db.reportSupervisor.update({ where: { id: sup.id }, data: { remindedAt: new Date(), notifyError: null } });
  return { sent: true, pending: trainees.length, email: sup.supervisorEmail, copiedTo: cc ?? null };
}

/** Reminder to trainees who were invited and have not uploaded. */
export async function remindTrainees(cycleId: string) {
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) return { sent: 0 };
  const rows = await db.reportAssignment.findMany({ where: { cycleId, submittedAt: null, invitedAt: { not: null } }, orderBy: { traineeName: "asc" } });
  let sent = 0;
  for (const a of rows) {
    if (!canUpload(a, cycle)) continue;
    const result = await sendTraineeInvite({ a, cycle, link: traineeLink(a.token), kind: "reminder" });
    if (result.ok) sent += 1;
    else await db.reportAssignment.update({ where: { id: a.id }, data: { inviteError: result.error } });
  }
  await db.reportCycle.update({ where: { id: cycleId }, data: { traineesRemindedAt: new Date() } });
  return { sent };
}

// ── Results to trainees ────────────────────────────────────────────────────

/**
 * E-mails each evaluated trainee their AI report (PDF) and supervisor rating. Only reports the supervisor has rated,
 * unless HR chooses to include the rest. Never re-sends to anyone already sent.
 */
export async function sendResultsForCycle(cycleId: string, { includeUnrated = false }: { includeUnrated?: boolean } = {}) {
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) return { sent: 0, failed: 0 };
  const rows = await db.reportAssignment.findMany({
    where: { cycleId, evalStatus: "done", resultsSentAt: null, ...(includeUnrated ? {} : { supervisorRating: { not: null } }) },
    orderBy: { traineeName: "asc" },
  });
  let sent = 0;
  let failed = 0;
  for (const a of rows) {
    try {
      const pdf = await reportPdf(a, cycle, { withSupervisor: true });
      const result = await sendResults({ a, cycle, pdf });
      if (!result.ok) throw new Error(result.error);
      sent += 1;
      await db.reportAssignment.update({ where: { id: a.id }, data: { resultsSentAt: new Date(), resultsError: null } });
    } catch (error) {
      failed += 1;
      await db.reportAssignment.update({ where: { id: a.id }, data: { resultsError: error instanceof Error ? error.message : String(error) } });
    }
  }
  log(`cycle ${cycleId}: results sent ${sent}, failed ${failed}`);
  return { sent, failed };
}

// ── The tick ───────────────────────────────────────────────────────────────

/** Run by the worker every minute. */
export async function runReportTick(now = new Date()) {
  // 1. Last date passed (or an evaluation interrupted by a restart): evaluate. claimCycle leaves one that is being worked on.
  const due = await db.reportCycle.findMany({
    where: { OR: [{ status: "collecting", submitBy: { lt: now } }, { status: "evaluating" }] },
    select: { id: true },
  });
  for (const { id } of due) await evaluateCycle(id);

  // 2. Reports that arrived after their cycle was evaluated (or whose scoring was cut off by a restart).
  const stale = new Date(now.getTime() - REPORT_STALE);
  const waiting = await db.reportAssignment.findMany({
    where: { cycle: { status: "reviewing" }, submittedAt: { not: null }, OR: [{ evalStatus: "pending" }, { evalStatus: "running", evalStartedAt: { lt: stale } }] },
    select: { id: true },
  });
  for (const { id } of waiting) await processLate(id);

  // 3. Trainee reminder, once, two days before the last date, and only if the invite went out at least a day earlier.
  const traineeDue = await db.reportCycle.findMany({
    where: { status: "collecting", traineesRemindedAt: null, submitBy: { gt: now, lte: new Date(now.getTime() + 2 * DAY) }, createdAt: { lte: new Date(now.getTime() - DAY) } },
    select: { id: true },
  });
  for (const { id } of traineeDue) await remindTrainees(id);

  // 4. Supervisor reminder, once, two days before their deadline, skipped for anyone notified less than a day ago.
  const supervisorsDue = await db.reportCycle.findMany({
    where: { status: "reviewing", supervisorsRemindedAt: null, reviewBy: { gt: now, lte: new Date(now.getTime() + 2 * DAY) } },
    select: { id: true },
  });
  for (const { id } of supervisorsDue) await remindSupervisors(id, { automatic: true });

  return { evaluated: due.length, late: waiting.length, traineeReminders: traineeDue.length, supervisorReminders: supervisorsDue.length };
}
