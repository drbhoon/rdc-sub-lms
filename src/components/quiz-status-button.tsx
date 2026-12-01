"use client";

import { setAssessmentStatus } from "@/actions/assessments";

/**
 * "Take offline" / "Make live" for one quiz. Either changes what learners can
 * sit, so each asks first, and each carries the quiz that was live when the
 * page was drawn so a click from an out-of-date page is not acted on.
 */
export function QuizStatusButton({ assessmentId, goLive, expectedLiveId, hasOtherLive }: {
  assessmentId: string;
  /** True to make this quiz live, false to take it offline. */
  goLive: boolean;
  /** The module's live quiz as the page drew it, or "" if none. */
  expectedLiveId: string;
  /** Another version is live now, so making this one live switches that one off. */
  hasOtherLive?: boolean;
}) {
  const question = goLive
    ? hasOtherLive ? "Make this version live? The version that is live now will be switched off." : "Make this version live for learners?"
    : "Take this quiz offline? Learners will not be able to take any quiz for this module until one is made live again.";
  return <form action={setAssessmentStatus} onSubmit={(event) => { if (!window.confirm(question)) event.preventDefault(); }}>
    <input type="hidden" name="assessmentId" value={assessmentId} />
    <input type="hidden" name="status" value={goLive ? "ACTIVE" : "INACTIVE"} />
    <input type="hidden" name="expectedLiveId" value={expectedLiveId} />
    <button className="secondary">{goLive ? "Make live" : "Take offline"}</button>
  </form>;
}
