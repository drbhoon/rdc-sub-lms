import { notFound, redirect } from "next/navigation";
import { KaushalPlayer } from "@/components/kaushal-player";
import { readDraft } from "@/lib/assessment-draft";
import { db } from "@/lib/db";
import { closeStoppedAttempt, dealtOf, mayContinue, publicQuestion, readTextDraft, setBQuestionsOf, setBRemaining } from "@/lib/kaushal-attempts";
import Link from "next/link";
import { ProctoredTest } from "@/components/proctor-client";
import { env } from "@/lib/env";
import { KAUSHAL_NAME, setAResult, type KaushalType } from "@/lib/kaushal-rules";
import { openWatchedSession, proctorConfigured, REASON_WORDS, type SessionGrant } from "@/lib/proctor";
import { stoppedReasons } from "@/lib/proctor-stopped";

const KAUSHAL_STOPPED_MESSAGE = "You are violating Rules. The test has been stopped.";
import { requireUser } from "@/lib/session";

export default async function KaushalSitting({ params }: { params: Promise<{ id: string; attemptId: string }> }) {
  const user = await requireUser();
  const { id, attemptId } = await params;
  if (!user.employeeId) notFound();
  const attempt = await db.kaushalAttempt.findFirst({ where: { id: attemptId, employeeId: user.employeeId, courseId: id } });
  if (!attempt) notFound();
  // Finished: the course's Kaushal page shows how it went.
  if (attempt.status === "SUBMITTED") redirect(`/learn/courses/${id}/kaushal`);
  if (!await mayContinue(attempt)) redirect(`/learn/courses/${id}/kaushal`);

  // Kaushal tests are always proctored (2027-01-01, replacing supervised sittings). The proctor service opens, or on a
  // reload reopens, the session of this attempt. If it cannot be reached the test goes ahead unwatched, as other
  // proctored tests do. A session the service has stopped closes the attempt with no result.
  let proctor: SessionGrant | null = null;
  let proctorDown = false;
  if (proctorConfigured() && !user.viewingAs) {
    try {
      proctor = await openWatchedSession({ id: attempt.id, title: KAUSHAL_NAME[attempt.type as KaushalType] ?? "Kaushal" }, user.id, { code: user.employee?.employeeCode ?? user.employeeId, name: user.employee?.name ?? user.email, email: user.email });
    } catch (error) {
      proctorDown = true;
      console.error("[proctor] could not open a Kaushal session:", error instanceof Error ? error.message : error);
    }
  }
  if (proctor?.status === "ended") {
    const reason = (await stoppedReasons([attempt.id])).get(attempt.id) ?? "stopped by the proctor";
    await closeStoppedAttempt(attempt.id, reason);
    return <main className="container"><section className="card">
      <h1>Test stopped</h1>
      {/* Dr Bhoon's words, less "contact HR": a Kaushal retake needs nobody, it opens by itself 30 days later. */}
      <p className="message error-box">{KAUSHAL_STOPPED_MESSAGE}</p>
      <p>Reason: {REASON_WORDS[reason] ?? reason}.</p>
      <p>This attempt has no result. A new attempt opens 30 days from today.</p>
      <p><Link href={`/learn/courses/${id}/kaushal`}>Back to Kaushal</Link></p>
    </section></main>;
  }

  const marks = setAResult(attempt.setAResult as { score: number; total: number } | null);
  const started = attempt.setBStartedAt;
  const remaining = setBRemaining(started);
  const player = <KaushalPlayer attemptId={attempt.id} courseId={id} initial={{
      phase: attempt.status === "SET_A" ? "A" : started ? "B" : "B_intro",
      setA: { questions: dealtOf(attempt).map(publicQuestion), savedAnswers: readDraft(attempt.setADraft), savedAt: attempt.setADraftSavedAt?.getTime() ?? 0 },
      setB: { questions: setBQuestionsOf(attempt), savedAnswers: readTextDraft(attempt.setBDraft), savedAt: attempt.setBDraftSavedAt?.getTime() ?? 0, remainingSeconds: remaining },
      setAResult: marks ? { percent: marks.percent, score: marks.score, total: marks.total } : null,
    }} />;
  return <main className="container">
    {proctor && <span className="badge">Proctored</span>}
    {proctorDown && <p className="notice">This test is proctored, but the camera check could not start just now. Go ahead with the test.</p>}
    {proctor
      ? <ProctoredTest base={env.PROCTOR_PUBLIC_PATH} sessionId={proctor.session_id} token={proctor.token} watchOnly={proctor.mode === "watch"}>{player}</ProctoredTest>
      : player}
  </main>;
}
