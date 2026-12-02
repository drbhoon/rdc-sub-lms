import { withBase } from "@/lib/base-path";
import { notFound } from "next/navigation";
import { AssessmentPlayer } from "@/components/assessment-player";
import { db } from "@/lib/db";
import { readDraft } from "@/lib/assessment-draft";
import { selectAttemptQuestions } from "@/lib/assessment-selection";
import { secondsLeft } from "@/lib/final-sitting";
import { requireUser } from "@/lib/session";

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
  const questions = selectAttemptQuestions(
    attempt.assessment.questions,
    attempt.id,
    attempt.totalQuestions || attempt.assessment.questions.length,
    attempt.assessment.shuffleQuestions,
  );

  return <main className="container">
    <span className="badge">MCQ Assessment</span>
    <h1>{attempt.assessment.title}</h1>
    <AssessmentPlayer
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
    />
  </main>;
}
