import { withBase } from "@/lib/base-path";
import { notFound } from "next/navigation";
import { AssessmentPlayer } from "@/components/assessment-player";
import { db } from "@/lib/db";
import { readDraft } from "@/lib/assessment-draft";
import { selectAttemptQuestions } from "@/lib/assessment-selection";
import { secondsLeft } from "@/lib/final-sitting";
import { requireUser } from "@/lib/session";
import { ProctoredTest } from "@/components/proctor-client";
import { env } from "@/lib/env";
import { isProctored, openWatchedSession, proctorConfigured, REASON_WORDS, type SessionGrant } from "@/lib/proctor";
import { settleStopped } from "@/lib/assessment-attempts";
import { STOPPED_MESSAGE, stoppedReasons } from "@/lib/proctor-stopped";

function StoppedTest({ courseId, reason, retake }: { courseId: string; reason?: string; retake: boolean }) {
  return <main className="container"><div className="card">
    <h1>Test stopped</h1>
    {retake
      ? <p>This test was stopped. HR has allowed you to take it again: start it from the course page.</p>
      : <p className="message error-box" role="alert"><strong>{STOPPED_MESSAGE}</strong></p>}
    {reason && <p className="muted">What was noted: {REASON_WORDS[reason] ?? reason}.</p>}
    <a className="button secondary" href={withBase(`/learn/courses/${courseId}`)}>Back to course</a>
  </div></main>;
}

export default async function AssessmentAttemptPage({ params }: { params: Promise<{ id: string; attemptId: string }> }) {
  const user = await requireUser();
  const { id, attemptId } = await params;
  if (!user.employeeId) notFound();
  const attempt = await db.assessmentAttempt.findUnique({
    where: { id: attemptId },
    include: {
      assessment: { include: { course: true, questions: { orderBy: { order: "asc" } } } },
    },
  });
  if (!attempt || attempt.employeeId !== user.employeeId || attempt.assessment.courseId !== id || attempt.assessment.course.status !== "PUBLISHED") notFound();

  if (attempt.status === "SUBMITTED") {
    return <main className="container"><div className="card"><h1>Assessment submitted</h1><div className="stat">{attempt.scorePercent}%</div><p>{attempt.passed ? "Passed" : "Not passed"}</p><a className="button secondary" href={withBase(`/learn/courses/${id}`)}>Back to course</a></div></main>;
  }
  if (attempt.status === "STOPPED") {
    return <StoppedTest courseId={id} reason={(await stoppedReasons([attempt.id])).get(attempt.id)} retake={Boolean(attempt.submittedAt)} />;
  }
  const questions = selectAttemptQuestions(
    attempt.assessment.questions,
    attempt.id,
    attempt.totalQuestions || attempt.assessment.questions.length,
    attempt.assessment.shuffleQuestions,
  );

  // A proctored test: the proctor service opens (or, on a reload, reopens) a session for this attempt. Watch mode
  // never keeps anyone from a test, so if the service cannot be reached the test simply goes ahead unwatched.
  let proctor: SessionGrant | null = null;
  let proctorDown = false;
  if (proctorConfigured() && !user.viewingAs && await isProctored(attempt.assessment.id)) {
    try {
      proctor = await openWatchedSession({ id: attempt.id, title: attempt.assessment.title }, user.id, { code: user.employee?.employeeCode ?? user.employeeId, name: user.employee?.name ?? user.email, email: user.email });
    } catch (error) {
      proctorDown = true;
      console.error("[proctor] could not open a session:", error instanceof Error ? error.message : error);
    }
  }

  if (proctor?.status === "ended") {
    return <StoppedTest courseId={id} reason={(await settleStopped([attempt.id])).get(attempt.id)} retake={false} />;
  }

  const player = <AssessmentPlayer
      attemptId={attempt.id}
      // Answers picked before a reload or a failed submit come back with the page.
      savedAnswers={readDraft(attempt.draftAnswers)}
      savedAt={attempt.draftSavedAt?.getTime() ?? 0}
      timeLimitSeconds={attempt.assessment.timeLimitSeconds}
      // The final carries on from the clock it already had: one attempt means
      // reloading the page cannot buy more time.
      initialRemainingSeconds={attempt.assessment.kind === "FINAL" ? secondsLeft(attempt.startedAt, attempt.assessment.timeLimitSeconds, new Date()) : undefined}
      questions={questions.map((question) => ({
        id: question.id,
        order: question.order,
        questionText: question.questionText,
        options: { A: question.optionA, B: question.optionB, C: question.optionC, D: question.optionD },
      }))}
    />;

  return <main className="container">
    <span className="badge">MCQ Assessment</span>
    {proctor && <span className="badge">Proctored</span>}
    <h1>{attempt.assessment.title}</h1>
    {proctorDown && <p className="notice">This test is proctored, but the camera check could not start just now. Go ahead with the test.</p>}
    {proctor
      ? <ProctoredTest base={env.PROCTOR_PUBLIC_PATH} sessionId={proctor.session_id} token={proctor.token} watchOnly={proctor.mode === "watch"}>{player}</ProctoredTest>
      : player}
  </main>;
}
