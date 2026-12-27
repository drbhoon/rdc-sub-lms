"use client";

import { decideStoppedTest } from "@/actions/proctor";

/** What an administrator can do with a test proctoring stopped. Neither can be taken back, so both ask first. */
export function StoppedTestActions({ sessionId, learner, answered, ownTest }: { sessionId: string; learner: string; answered: number; ownTest: boolean }) {
  if (ownTest) return <p className="notice">This is your own test. Another administrator, or a Super Admin, has to decide it.</p>;
  const ask = (text: string) => (event: React.FormEvent) => { if (!window.confirm(text)) event.preventDefault(); };
  return <div className="proctor-actions">
    <form action={decideStoppedTest} onSubmit={ask(`Allow ${learner} to take this test again? They start afresh; the answers of the stopped test are not marked.`)}>
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="decision" value="retake" />
      <button>Allow a retake</button>
    </form>
    <form action={decideStoppedTest} onSubmit={ask(`Accept ${learner}'s answers? The ${answered} answered before the test was stopped are marked now, and that is their result.`)}>
      <input type="hidden" name="sessionId" value={sessionId} />
      <input type="hidden" name="decision" value="accept" />
      <button className="secondary">Accept the answers ({answered} answered)</button>
    </form>
  </div>;
}

/** Switching the stopping of tests on or off, asked first because it changes every proctored test from then on. */
export function ProctorModeButton({ action, enforcing }: { action: (formData: FormData) => Promise<void>; enforcing: boolean }) {
  return <form action={action} onSubmit={(event) => {
    if (!window.confirm(enforcing
      ? "Go back to watch only? Tests started from now on are recorded but never stopped."
      : "Stop tests for rule violations? Every proctored test started from now on ends at the first clear violation listed here.")) event.preventDefault();
  }}>
    <input type="hidden" name="mode" value={enforcing ? "watch" : "enforce"} />
    <button className={enforcing ? "secondary" : ""}>{enforcing ? "Switch to watch only" : "Switch on: stop tests for violations"}</button>
  </form>;
}
