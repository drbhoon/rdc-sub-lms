/**
 * The parts of a Kaushal sitting that need no database: what is stored on an attempt, the clocks, and the marking of Set A.
 * Kept apart so they can be tested on their own and used by the browser-facing pages.
 */
import type { KaushalAttempt } from "@prisma/client";
import { cleanOption, DEFAULT_MCQ_SECONDS, SET_B, SET_B_SECONDS } from "./kaushal-rules";
import { SUBMIT_GRACE_SECONDS, type Draft } from "./assessment-draft";

// ── What is stored ─────────────────────────────────────────────────────────

/** One Set A question as dealt: the right answer stays on the server. */
export type DealtQuestion = {
  id: string;
  question: string;
  options: { A: string; B: string; C: string; D: string };
  correct: string;
  timeSeconds: number;
};

/** What the browser is allowed to see of a Set A question. */
export type PublicQuestion = Omit<DealtQuestion, "correct">;

export type SetAMarked = {
  score: number;
  total: number;
  questions: { question: string; options: DealtQuestion["options"]; selected: string; correct: string; isCorrect: boolean }[];
};

/** Set B answers by position: "0" to "9". */
export type TextDraft = Record<string, string>;

const MAX_ANSWER_CHARACTERS = 6000;

/** Whatever came from storage or a request, reduced to clean text answers. Never throws. */
export function readTextDraft(value: unknown, count = SET_B.questions): TextDraft {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out: TextDraft = {};
  for (const [key, text] of Object.entries(value)) {
    const index = Number(key);
    if (Number.isInteger(index) && index >= 0 && index < count && typeof text === "string") out[String(index)] = text.slice(0, MAX_ANSWER_CHARACTERS);
  }
  return out;
}

export const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export const dealtOf = (attempt: Pick<KaushalAttempt, "setAQuestions">) => asArray<DealtQuestion>(attempt.setAQuestions);
export const setBQuestionsOf = (attempt: Pick<KaushalAttempt, "setBQuestions">) => asArray<string>(attempt.setBQuestions).map(String);

/** The question without its right answer. */
export const publicQuestion = (q: DealtQuestion): PublicQuestion => ({ id: q.id, question: q.question, options: q.options, timeSeconds: q.timeSeconds });

/** What is left of Set B's clock, counted from when it started (the server's clock, not the browser's). */
export function setBRemaining(startedAt: Date | null, now = new Date()): number {
  if (!startedAt) return SET_B_SECONDS;
  return Math.max(0, SET_B_SECONDS - Math.floor((now.getTime() - startedAt.getTime()) / 1000));
}

// ── Deadlines ──────────────────────────────────────────────────────────────

/** The whole of Set A: every question's own time added up. */
export const setASeconds = (questions: { timeSeconds: number }[]) => questions.reduce((sum, q) => sum + (q.timeSeconds || DEFAULT_MCQ_SECONDS), 0);

/** When an unfinished attempt is closed from what was saved, because its time (and a grace period) is over. */
export function expiryOf(attempt: Pick<KaushalAttempt, "status" | "startedAt" | "setAQuestions" | "setBStartedAt">): Date | null {
  const grace = SUBMIT_GRACE_SECONDS * 1000;
  if (attempt.status === "SET_A") return new Date(attempt.startedAt.getTime() + setASeconds(dealtOf(attempt)) * 1000 + grace);
  if (attempt.status === "SET_B" && attempt.setBStartedAt) return new Date(attempt.setBStartedAt.getTime() + SET_B_SECONDS * 1000 + grace);
  return null;
}


/** Mark Set A against what was dealt. Pure: no database. */
export function markSetA(dealt: DealtQuestion[], answers: Draft): SetAMarked {
  const questions = dealt.map((q) => {
    const selected = cleanOption(answers[q.id]);
    return { question: q.question, options: q.options, selected, correct: q.correct, isCorrect: selected !== "" && selected === q.correct };
  });
  return { score: questions.filter((q) => q.isCorrect).length, total: questions.length, questions };
}

