import { StoppedTestActions } from "@/components/stopped-test-actions";
import { readDraft } from "@/lib/assessment-draft";
import { settleStopped, stoppedAndWaiting } from "@/lib/assessment-attempts";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { listSessions, proctorConfigured, REASON_WORDS } from "@/lib/proctor";

const dayAgo = () => new Date(Date.now() - 24 * 3600_000);

/**
 * On a course's Assessments page: the learners whose test proctoring stopped and who wait for a decision, with the
 * decision right there (HR's feedback, 2026-12-27: it could only be found under Proctoring). Nothing when none wait.
 */
export async function StoppedTestsCard({ courseId, viewer }: { courseId: string; viewer: { employeeId: string | null; superAdmin: boolean } }) {
  if (!proctorConfigured()) return null;
  // A phone that went away never told LMS about its stop, so the attempts still open are asked about first.
  const open = await db.assessmentAttempt.findMany({
    where: { assessment: { courseId }, status: "IN_PROGRESS", startedAt: { gt: dayAgo() } },
    select: { id: true }, orderBy: { startedAt: "desc" }, take: 200,
  });
  await settleStopped(open.map((attempt) => attempt.id));
  const waiting = await db.assessmentAttempt.findMany({
    where: { assessment: { courseId }, ...stoppedAndWaiting },
    select: { id: true, employeeId: true, startedAt: true, draftAnswers: true, assessment: { select: { title: true } }, employee: { select: { name: true, employeeCode: true } } },
    orderBy: { startedAt: "desc" }, take: 50,
  });
  if (!waiting.length) return null;
  const rows = await Promise.all(waiting.map(async (attempt) => ({ attempt, session: await listSessions(1, attempt.id).then((found) => found[0] ?? null, () => null) })));

  return <div className="card" id="stopped-tests">
    <h2>Tests stopped by proctoring ({waiting.length})</h2>
    <p className="muted">Each person below cannot take the test again until you decide. Open the photos and timeline first if you are unsure.</p>
    {rows.map(({ attempt, session }) => <div key={attempt.id} className="stopped-row">
      <p><strong>{attempt.employee.name}</strong> <span className="muted">{attempt.employee.employeeCode}</span><br />
        {attempt.assessment.title} <span className="muted">started {formatIst(attempt.startedAt)}</span><br />
        {session?.end_reason && <>Stopped: {REASON_WORDS[session.end_reason] ?? session.end_reason}. </>}
        {session && <a href={withBase(`/admin/proctoring/${session.id}`)}>Photos and timeline</a>}</p>
      {!session
        ? <p className="notice">The proctoring service did not answer, so this cannot be decided just now. Please try again in a minute.</p>
        : <StoppedTestActions sessionId={session.id} learner={attempt.employee.name} answered={Object.keys(readDraft(attempt.draftAnswers)).length}
            ownTest={attempt.employeeId === viewer.employeeId && !viewer.superAdmin} />}
    </div>)}
  </div>;
}
