/**
 * Kaushal skill certification: names, the two sets, and how a result is decided.
 *
 * Ported from the EVAL app (shared/kaushal.js) so a pass mark or a name changes in one place. The
 * scheme is the one HR locked on 2026-11-25:
 *
 *   Set A  30 MCQs, pass mark 80%, weight 40%
 *   Set B  10 subjective questions, pass mark 60%, weight 60%
 *   Set B opens only after passing Set A; below 80% the test ends there and HR allows a retest.
 *   PASS = both sets passed. Final score = 0.4 x Set A % + 0.6 x Set B %.
 *
 * The type keys (kaushal_mm, ...) are the ones EVAL stored on every result, so they stay.
 */

/** In the order HR lists them. */
export const KAUSHAL_TYPES = ["kaushal_mm", "kaushal_batching", "kaushal_tech"] as const;
export type KaushalType = (typeof KAUSHAL_TYPES)[number];

export const KAUSHAL_NAME: Record<KaushalType, string> = {
  kaushal_mm: "Kaushal Materials",
  kaushal_batching: "Kaushal Batching",
  kaushal_tech: "Kaushal Technical",
};

export const SET_A = { questions: 30, passPercent: 80, weight: 0.4 };
export const SET_B = { questions: 10, passPercent: 60, weight: 0.6 };

/** Set B is one sitting: the total time for all ten answers (EVAL gave 20 minutes). */
export const SET_B_SECONDS = 20 * 60;
/** Set A gives each question its own time; this is used when the bank does not say. */
export const DEFAULT_MCQ_SECONDS = 30;

export const isKaushalType = (value: unknown): value is KaushalType => typeof value === "string" && (KAUSHAL_TYPES as readonly string[]).includes(value);

export const NOT_QUALIFIED_MESSAGE = "Your Set A marks do not qualify you for Set B. A new attempt opens 30 days after this test.";

const round1 = (n: number) => Math.round(n * 10) / 10;

export type SetAStored = { score: number; total: number };
export type SetBStored = { points: number; max: number };

/** Set A from the graded MCQs, or null if not taken. */
export function setAResult(partA: SetAStored | null | undefined) {
  if (!partA || !Number(partA.total)) return null;
  const percent = round1((Number(partA.score) / Number(partA.total)) * 100);
  return { score: Number(partA.score), total: Number(partA.total), percent, pass: percent >= SET_A.passPercent };
}

/** Set B from the stored AI scoring, or null if not scored. */
export function setBResult(evaluation: SetBStored | null | undefined) {
  if (!evaluation || !Number(evaluation.max)) return null;
  const percent = round1((Number(evaluation.points) / Number(evaluation.max)) * 100);
  return { points: Number(evaluation.points), max: Number(evaluation.max), percent, pass: percent >= SET_B.passPercent };
}

export const finalScore = (a: { percent: number }, b: { percent: number }) => round1(SET_A.weight * a.percent + SET_B.weight * b.percent);

export type Verdict =
  | "not_started"
  | "in_progress"
  | "not_qualified"
  | "evaluating"
  | "eval_failed"
  | "pass"
  | "fail"
  | "no_set_a"
  | "not_scored"
  | "stopped";

export const VERDICT_LABEL: Record<Verdict, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  not_qualified: "Not qualified – retest",
  evaluating: "Scoring…",
  eval_failed: "Scoring failed",
  pass: "PASS",
  fail: "FAIL",
  no_set_a: "No Set A taken",
  not_scored: "Old rules – not scored",
  stopped: "Stopped by proctor – no result",
};

export type SummaryInput = {
  /** True once the whole attempt is closed (Set A failed, or Set B submitted). */
  finished: boolean;
  /** Set A as graded, once it has been submitted. */
  partA: SetAStored | null | undefined;
  /** Set B as scored by the AI. */
  evaluation: SetBStored | null | undefined;
  /** queued | running | done | failed, or null when Set B was never queued. */
  evalStatus: string | null | undefined;
};

/**
 * Where one attempt stands.
 *
 *   not_started    nothing answered yet
 *   in_progress    Set A or Set B under way
 *   not_qualified  Set A below the pass mark: no Set B, a retest is needed
 *   evaluating     Set B submitted, AI scoring in progress
 *   eval_failed    the AI scoring failed; Re-evaluate retries it
 *   pass / fail    both sets known
 *   no_set_a       Set B scored but no Set A was taken (results brought over from before MCQs existed)
 *   not_scored     finished under the old rules and never scored on the new scale
 */
export function summarize(row: SummaryInput) {
  const setA = setAResult(row.partA);
  const setB = setBResult(row.evaluation);
  const out: { setA: ReturnType<typeof setAResult>; setB: ReturnType<typeof setBResult>; final: number | null; verdict: Verdict } = {
    setA, setB, final: null, verdict: "not_started",
  };

  if (!row.finished) {
    out.verdict = row.partA ? "in_progress" : "not_started";
    return out;
  }
  if (setA && !setA.pass) {
    out.verdict = "not_qualified";
    return out;
  }
  if (setA && setB) {
    out.final = finalScore(setA, setB);
    out.verdict = setB.pass ? "pass" : "fail";
    return out;
  }
  if (!setA && setB) {
    out.verdict = "no_set_a";
    return out;
  }
  if (row.evalStatus === "queued" || row.evalStatus === "running") out.verdict = "evaluating";
  else if (row.evalStatus === "failed") out.verdict = "eval_failed";
  else out.verdict = "not_scored";
  return out;
}

/** A MCQ answer letter, upper case, or "". */
export const cleanOption = (value: unknown) => {
  const letter = String(value ?? "").trim().toUpperCase();
  return letter === "A" || letter === "B" || letter === "C" || letter === "D" ? letter : "";
};
