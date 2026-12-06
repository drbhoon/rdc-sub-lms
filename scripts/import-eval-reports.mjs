/**
 * Brings the monthly trainee reports over from the EVAL app (database hr_eval) into the LMS (hr_lms):
 * every cycle (Operations and Sales) with its trainees' uploads, AI evaluations, copy/repeat flags, supervisor ratings,
 * the supervisors' links and the AI's overlap verdicts.
 *
 * Everything keeps its place: the upload and supervisor links already e-mailed (the tokens) are kept as they are, so a
 * trainee or supervisor who still has an old link finds the same report here once EVAL's report routes are pointed at the LMS.
 * The "repeats an earlier report" check reads these old reports, so bringing them over keeps that memory.
 *
 * Safe to run again: a cycle is recognised by its EVAL id (legacyId) and a trainee by (cycle, employee code), and
 * anything already here is left exactly as it is. The flags inside a report name the other report by id, so those ids
 * are translated from EVAL's numbers to the LMS ones as the rows are written.
 *
 *   docker compose exec lms node scripts/import-eval-reports.mjs --dry-run     # see what would happen
 *   docker compose exec lms node scripts/import-eval-reports.mjs               # do it
 *
 * The EVAL database is the one beside the LMS's own (same server and login), unless EVAL_DATABASE_URL says otherwise.
 * Turn off EVAL's report reminders (its scheduler) before or right after running this, or both apps would remind people.
 */
import { PrismaClient } from "@prisma/client";

const dryRun = process.argv.includes("--dry-run");

const lmsUrl = process.env.DATABASE_URL;
if (!lmsUrl) throw new Error("DATABASE_URL is not set.");
const evalUrl = process.env.EVAL_DATABASE_URL || lmsUrl.replace(/\/[^/?]+(\?.*)?$/, "/hr_eval$1");

const lms = new PrismaClient();
const evalDb = new PrismaClient({ datasourceUrl: evalUrl });

const json = (value) => {
  if (value && typeof value === "object") return value;
  try { return JSON.parse(value ?? "null"); } catch { return null; }
};

/** The flags of one report, with the other report's ids turned from EVAL numbers into LMS ones. A flag whose other report is not here is dropped. */
function translateFlags(raw, assignmentIds, cycleIds) {
  const list = json(raw);
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const flag of list) {
    const assignmentId = assignmentIds.get(Number(flag?.other?.assignment_id));
    const cycleId = cycleIds.get(Number(flag?.other?.cycle_id));
    if (!assignmentId || !cycleId) continue;
    out.push({ ...flag, other: { ...flag.other, assignment_id: assignmentId, cycle_id: cycleId } });
  }
  return out;
}

/** A real LMS id, as opposed to the placeholder a dry run hands out for a cycle it did not write. */
const real = (id) => Boolean(id) && !String(id).startsWith("dry-");

async function tableExists(name) {
  const rows = await evalDb.$queryRawUnsafe("SELECT to_regclass($1)::text AS t", `public.${name}`);
  return Boolean(rows[0]?.t);
}

async function main() {
  console.log(`${dryRun ? "[dry run] " : ""}Reading trainee reports from the EVAL database…`);
  if (!await tableExists("report_cycles")) {
    console.log("  EVAL has no report tables (no reports were ever started there). Nothing to do.");
    return;
  }

  const cycles = await evalDb.$queryRawUnsafe("SELECT * FROM report_cycles ORDER BY id");
  const knownCycles = new Map((await lms.reportCycle.findMany({ where: { legacyId: { not: null } }, select: { id: true, legacyId: true } })).map((c) => [c.legacyId, c.id]));

  // Pass 1: cycles, supervisors and trainees. Tokens are unique across the LMS, so a clash is reported, not overwritten.
  const cycleIds = new Map(knownCycles);          // EVAL cycle id → LMS cycle id
  const assignmentIds = new Map();                // EVAL assignment id → LMS assignment id
  const imported = [];                            // [{ old: EVAL row, id: LMS id }] for the rows written this run, to translate their flags
  let newCycles = 0, newTrainees = 0, skippedTrainees = 0, newSupervisors = 0, clashes = 0;

  for (const cycle of cycles) {
    const fresh = !cycleIds.has(cycle.id);
    let lmsCycleId = cycleIds.get(cycle.id);
    if (fresh) {
      newCycles += 1;
      if (!dryRun) {
        const created = await lms.reportCycle.create({
          data: {
            legacyId: cycle.id, track: cycle.track, periodLabel: cycle.period_label, submitBy: cycle.submit_by, reviewBy: cycle.review_by,
            status: cycle.status, createdBy: cycle.created_by, createdAt: cycle.created_at, evalStartedAt: cycle.eval_started_at,
            evalHeartbeatAt: cycle.eval_heartbeat_at, evaluatedAt: cycle.evaluated_at,
            traineesRemindedAt: cycle.trainees_reminded_at, supervisorsRemindedAt: cycle.supervisors_reminded_at,
          },
        });
        lmsCycleId = created.id;
        cycleIds.set(cycle.id, lmsCycleId);
      } else {
        cycleIds.set(cycle.id, `dry-cycle-${cycle.id}`);
      }
    }

    const supervisors = await evalDb.$queryRawUnsafe("SELECT * FROM report_supervisors WHERE cycle_id = $1 ORDER BY id", cycle.id);
    for (const s of supervisors) {
      const have = real(lmsCycleId)
        ? await lms.reportSupervisor.findFirst({ where: { OR: [{ cycleId: lmsCycleId, supervisorCode: s.supervisor_code }, { token: s.token }] }, select: { id: true } })
        : null;
      if (have) continue;
      newSupervisors += 1;
      if (!dryRun) {
        await lms.reportSupervisor.create({
          data: {
            cycleId: lmsCycleId, supervisorCode: s.supervisor_code, supervisorName: s.supervisor_name, supervisorEmail: s.supervisor_email,
            token: s.token, notifiedAt: s.notified_at, notifyError: s.notify_error, remindedAt: s.reminded_at,
          },
        });
      }
    }

    // ::float8 so Prisma hands back plain numbers rather than Decimal objects.
    const trainees = await evalDb.$queryRawUnsafe("SELECT *, ai_percent::float8 AS ai_percent_f, ai_points::float8 AS ai_points_f FROM report_assignments WHERE cycle_id = $1 ORDER BY id", cycle.id);
    for (const a of trainees) {
      const existing = real(lmsCycleId)
        ? await lms.reportAssignment.findFirst({ where: { OR: [{ cycleId: lmsCycleId, traineeCode: a.trainee_code }, { token: a.token }] }, select: { id: true, cycleId: true, traineeCode: true } })
        : null;
      if (existing) {
        if (existing.cycleId === lmsCycleId && existing.traineeCode === a.trainee_code) assignmentIds.set(a.id, existing.id);
        else clashes += 1;
        skippedTrainees += 1;
        continue;
      }
      newTrainees += 1;
      if (dryRun) { assignmentIds.set(a.id, `dry-${a.id}`); continue; }
      const created = await lms.reportAssignment.create({
        data: {
          cycleId: lmsCycleId, token: a.token, traineeCode: a.trainee_code, traineeName: a.trainee_name, traineeEmail: a.trainee_email,
          traineeLocation: a.trainee_location, traineeDesignation: a.trainee_designation, personId: a.person_id,
          supervisorCode: a.supervisor_code, supervisorName: a.supervisor_name, supervisorEmail: a.supervisor_email,
          hrSpocCode: a.hr_spoc_code, hrSpocName: a.hr_spoc_name, hrSpocEmail: a.hr_spoc_email,
          reopenUntil: a.reopen_until, invitedAt: a.invited_at, inviteError: a.invite_error,
          fileName: a.file_name, fileMime: a.file_mime, fileSize: a.file_size, fileData: a.file_data ?? undefined,
          submittedAt: a.submitted_at, submittedBy: a.submitted_by, reportText: a.report_text, textSource: a.text_source,
          evalStatus: a.eval_status, evalError: a.eval_error, evaluatedAt: a.evaluated_at,
          aiResult: json(a.ai_result) ?? undefined, aiPercent: a.ai_percent_f, aiPoints: a.ai_points_f,
          flagsCheckedAt: a.flags_checked_at, supervisorRating: a.supervisor_rating, supervisorComments: a.supervisor_comments,
          reviewedAt: a.reviewed_at, resultsSentAt: a.results_sent_at, resultsError: a.results_error, createdAt: a.created_at,
        },
        select: { id: true },
      });
      assignmentIds.set(a.id, created.id);
      imported.push({ old: a, id: created.id });
    }
  }

  // Pass 2: now every report has its LMS id, the flags can point at the right ones.
  let flagged = 0;
  if (!dryRun) {
    for (const { old, id } of imported) {
      const flags = translateFlags(old.flags, assignmentIds, cycleIds);
      if (flags.length) flagged += 1;
      await lms.reportAssignment.update({ where: { id }, data: { flags } });
    }
  }

  // The AI's verdicts on overlaps: kept so no re-check pays for the same question twice.
  let newVerdicts = 0;
  if (await tableExists("report_overlap_judgements")) {
    const verdicts = await evalDb.$queryRawUnsafe("SELECT * FROM report_overlap_judgements");
    for (const v of verdicts) {
      const subjectId = assignmentIds.get(v.subject_id);
      const otherId = assignmentIds.get(v.other_id);
      if (!subjectId || !otherId) continue;
      if (dryRun) { newVerdicts += 1; continue; }
      const have = await lms.reportOverlapJudgement.findUnique({ where: { subjectId_otherId: { subjectId, otherId } }, select: { subjectId: true } });
      if (have) continue;
      await lms.reportOverlapJudgement.create({
        data: { subjectId, otherId, fingerprint: v.fingerprint, verdict: v.verdict, explanation: v.explanation, judgedAt: v.judged_at },
      });
      newVerdicts += 1;
    }
  }

  const verb = dryRun ? "would be brought over" : "brought over";
  console.log(`  Cycles: ${newCycles} ${verb}, ${cycles.length - newCycles} already here (of ${cycles.length} in EVAL).`);
  console.log(`  Trainees: ${newTrainees} ${verb}, ${skippedTrainees} already here.`);
  console.log(`  Supervisors: ${newSupervisors} ${verb}.`);
  console.log(`  Overlap verdicts: ${newVerdicts} ${verb}.`);
  if (!dryRun) console.log(`  Reports carrying red flags: ${flagged}.`);
  if (clashes) console.log(`  WARNING: ${clashes} trainee link(s) in EVAL already belong to a different trainee/cycle in the LMS; those were skipped. Look at them by hand.`);
  console.log(dryRun ? "Dry run only: nothing was written." : "Done.");
}

main()
  .catch((error) => { console.error("Import failed:", error instanceof Error ? error.message : error); process.exitCode = 1; })
  .finally(async () => { await lms.$disconnect(); await evalDb.$disconnect(); });
