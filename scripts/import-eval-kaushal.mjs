/**
 * Brings the Kaushal data over from the EVAL app (database hr_eval) into the LMS (hr_lms):
 *
 *   - the Set A question banks (kaushal_mcq_questions), for any certification whose LMS bank is still empty;
 *   - every finished Kaushal result (interviews), as a read-only record HR can open, download and re-score.
 *
 * Safe to run again: a result is recognised by its EVAL join code and skipped if it is already here, and a
 * bank that already has questions in the LMS is left alone (an upload there is newer than EVAL's copy).
 * Old results belong to no employee account (EVAL only recorded a typed name), so they carry just that
 * name; nothing is guessed.
 *
 *   docker compose exec lms node scripts/import-eval-kaushal.mjs --dry-run     # see what would happen
 *   docker compose exec lms node scripts/import-eval-kaushal.mjs               # do it
 *
 * The EVAL database is the one beside the LMS's own (same server and login), unless EVAL_DATABASE_URL says otherwise.
 */
import { PrismaClient } from "@prisma/client";

const TYPES = ["kaushal_mm", "kaushal_batching", "kaushal_tech"];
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

/** The candidate screen's transcript, back into question and answer pairs (same reading as the EVAL app). */
function parseTranscript(raw) {
  return String(raw || "")
    .split(/\n--- Q\d+: /)
    .slice(1)
    .map((chunk) => {
      const cut = chunk.indexOf(" ---\n");
      const question = (cut >= 0 ? chunk.slice(0, cut) : chunk).trim();
      let answer = cut >= 0 ? chunk.slice(cut + 5) : "";
      answer = answer.replace(/^Candidate Answer:\s*/, "").trim();
      if (answer === "No answer provided.") answer = "";
      return { question, answer };
    })
    .filter((qa) => qa.question);
}

const fromTranscript = (raw, label) => {
  const m = String(raw || "").match(new RegExp(`${label}:\\s*(.+)`, "i"));
  return m && m[1].trim() !== "N/A" ? m[1].trim() : "";
};

function setAFrom(partA) {
  if (!partA || !Array.isArray(partA.questions)) return null;
  return {
    score: Number(partA.score) || 0,
    total: Number(partA.total) || partA.questions.length,
    questions: partA.questions.map((q) => ({
      question: String(q.question ?? ""),
      options: { A: String(q.option_a ?? ""), B: String(q.option_b ?? ""), C: String(q.option_c ?? ""), D: String(q.option_d ?? "") },
      selected: ["A", "B", "C", "D"].includes(String(q.selected_option)) ? String(q.selected_option) : "",
      correct: String(q.correct_option ?? ""),
      isCorrect: Boolean(q.is_correct),
    })),
  };
}

function evaluationFrom(result) {
  if (!result || !Number(result.max)) return null;
  return {
    questions: Array.isArray(result.questions) ? result.questions.map((q) => ({ question: String(q.question ?? ""), answer: String(q.answer ?? ""), score: Number(q.score) || 0, feedback: String(q.feedback ?? "") })) : [],
    strengths: Array.isArray(result.strengths) ? result.strengths.map(String) : [],
    improvements: Array.isArray(result.improvements) ? result.improvements.map(String) : [],
    summary: String(result.summary ?? ""),
    points: Number(result.points) || 0,
    max: Number(result.max) || 0,
    scoredAt: String(result.scored_at ?? ""),
  };
}

async function main() {
  console.log(`${dryRun ? "[dry run] " : ""}Reading Kaushal data from the EVAL database…`);

  // ── Question banks ──
  const banks = await evalDb.$queryRawUnsafe(
    `SELECT assessment_type, sr_no, question, option_a, option_b, option_c, option_d, answer_option, time_seconds
       FROM kaushal_mcq_questions WHERE assessment_type = ANY($1) ORDER BY assessment_type, sr_no`, TYPES);
  for (const type of TYPES) {
    const rows = banks.filter((row) => row.assessment_type === type);
    const have = await lms.kaushalQuestion.count({ where: { type } });
    if (have) { console.log(`  ${type}: the LMS already has ${have} questions, left as they are (EVAL has ${rows.length}).`); continue; }
    if (!rows.length) { console.log(`  ${type}: no Set A questions in EVAL.`); continue; }
    console.log(`  ${type}: ${rows.length} Set A questions ${dryRun ? "would be" : "being"} copied.`);
    if (!dryRun) {
      await lms.kaushalQuestion.createMany({
        data: rows.map((q) => ({
          type, srNo: Number(q.sr_no), question: q.question, optionA: q.option_a, optionB: q.option_b, optionC: q.option_c, optionD: q.option_d,
          correctOption: String(q.answer_option).trim().toUpperCase(), timeSeconds: Number(q.time_seconds) || 30,
        })),
      });
    }
  }

  // ── Results ──
  const results = await evalDb.$queryRawUnsafe(
    `SELECT join_code, assessment_type, candidate_details, transcript_answers, kaushal_result, eval_status, eval_error,
            evaluated_at, submitted_at, created_at
       FROM interviews WHERE assessment_type = ANY($1) AND status = 'completed' ORDER BY created_at`, TYPES);
  const known = new Set((await lms.kaushalAttempt.findMany({ where: { legacyCode: { not: null } }, select: { legacyCode: true } })).map((row) => row.legacyCode));
  let added = 0; let skipped = 0;
  for (const row of results) {
    if (known.has(row.join_code)) { skipped += 1; continue; }
    const details = json(row.candidate_details) ?? {};
    const answers = json(row.transcript_answers) ?? {};
    const raw = answers.part_b?.raw || answers.raw || "";
    const setBAnswers = parseTranscript(raw);
    const evaluation = evaluationFrom(json(row.kaushal_result));
    const taken = row.submitted_at ?? row.created_at;
    const data = {
      type: row.assessment_type,
      status: "SUBMITTED",
      candidateName: details.name || fromTranscript(raw, "Name") || "Candidate",
      qualification: details.qualification || fromTranscript(raw, "Qualification") || null,
      legacyCode: row.join_code,
      startedAt: row.created_at,
      submittedAt: taken,
      setAResult: setAFrom(answers.part_a) ?? undefined,
      setASubmittedAt: answers.part_a ? taken : undefined,
      setBAnswers: setBAnswers.length ? setBAnswers : undefined,
      evaluation: evaluation ?? undefined,
      evalStatus: row.eval_status && ["queued", "running", "done", "failed"].includes(row.eval_status) ? (row.eval_status === "running" || row.eval_status === "queued" ? null : row.eval_status) : evaluation ? "done" : null,
      evalError: row.eval_error ?? null,
      evaluatedAt: row.evaluated_at ?? undefined,
    };
    added += 1;
    if (!dryRun) await lms.kaushalAttempt.create({ data });
  }
  console.log(`  Results: ${added} ${dryRun ? "would be " : ""}brought over, ${skipped} already here (of ${results.length} finished in EVAL).`);
  console.log(dryRun ? "Dry run only: nothing was written." : "Done.");
}

main()
  .catch((error) => { console.error("Import failed:", error instanceof Error ? error.message : error); process.exitCode = 1; })
  .finally(async () => { await lms.$disconnect(); await evalDb.$disconnect(); });
