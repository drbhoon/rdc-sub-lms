/**
 * Answers picked in a test that has not been submitted yet. They are saved as the learner goes, on the
 * server and on their own device, so that a failed Submit, a reload, a dropped network or a dead battery
 * never loses them. Pure rules only: used in the browser, on the server and by the worker.
 */
export type Choice = "A" | "B" | "C" | "D";

/** Question id to the option picked. A question not answered is simply absent. */
export type Draft = Record<string, Choice>;

const CHOICES: readonly string[] = ["A", "B", "C", "D"];

/** A test is a few hundred questions at most; anything far beyond that is not one of ours. */
const MAX_ANSWERS = 500;

/** Whatever came from storage or a request, reduced to a clean set of answers. Never throws. */
export function readDraft(value: unknown): Draft {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const draft: Draft = {};
  for (const [questionId, choice] of Object.entries(value).slice(0, MAX_ANSWERS)) {
    if (questionId.length <= 64 && typeof choice === "string" && CHOICES.includes(choice)) draft[questionId] = choice as Choice;
  }
  return draft;
}

/**
 * The server's copy and this device's copy of the same attempt, put together. Neither side's answers are
 * dropped; where both have the same question, the copy saved later wins.
 */
export function combineDrafts(server: { answers: Draft; at: number }, device: { answers: Draft; at: number }): Draft {
  return device.at > server.at ? { ...server.answers, ...device.answers } : { ...device.answers, ...server.answers };
}

export function sameDraft(left: Draft, right: Draft) {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/** Marks the answers against the questions this attempt was offered. Anything else in the draft is ignored. */
export function scoreDraft(questions: { id: string; correctOption: string }[], draft: Draft, passPercentage: number) {
  const answers = questions.map((question) => {
    const selectedOption = draft[question.id] ?? null;
    return { questionId: question.id, selectedOption, isCorrect: selectedOption === question.correctOption };
  });
  const correctAnswers = answers.filter((answer) => answer.isCorrect).length;
  const totalQuestions = questions.length;
  const scorePercent = totalQuestions ? Math.round((correctAnswers / totalQuestions) * 1000) / 10 : 0;
  return { answers, correctAnswers, totalQuestions, scorePercent, passed: scorePercent >= passPercentage };
}

/** How long after the clock runs out a browser is still given to send the answers itself. */
export const SUBMIT_GRACE_SECONDS = 10 * 60;

export function pastSubmitting(startedAt: Date, timeLimitSeconds: number, now: Date) {
  return now.getTime() - startedAt.getTime() >= (timeLimitSeconds + SUBMIT_GRACE_SECONDS) * 1000;
}
