/**
 * Whether a "Make live" / "Take offline" click should still be acted on.
 *
 * The button is drawn from what the page showed when it was opened, which can
 * be hours old: a teacher with an old page open could press "Make live" on v1
 * and silently switch off the v3 the administrator had put live since. So each
 * click carries what the page believed, and is acted on only if that is still
 * true.
 *
 * - `expectedLiveId` is the module's live quiz as the page drew it ("" if none).
 * - `currentLiveId` is the module's live quiz now ("" if none).
 */
export type QuizStatusDecision = "apply" | "stale" | "unchanged";

export function decideQuizStatusChange(input: {
  target: "ACTIVE" | "INACTIVE";
  assessmentId: string;
  assessmentIsActive: boolean;
  expectedLiveId: string;
  currentLiveId: string;
}): QuizStatusDecision {
  const { target, assessmentId, assessmentIsActive, expectedLiveId, currentLiveId } = input;
  // The module's live quiz is no longer the one the page showed: do nothing and let the page redraw.
  if (expectedLiveId !== currentLiveId) return "stale";
  if (target === "ACTIVE") return assessmentIsActive ? "unchanged" : "apply";
  return assessmentIsActive && assessmentId === currentLiveId ? "apply" : "unchanged";
}
