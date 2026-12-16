import { notFound, redirect } from "next/navigation";
import { KaushalPlayer } from "@/components/kaushal-player";
import { readDraft } from "@/lib/assessment-draft";
import { db } from "@/lib/db";
import { dealtOf, mayContinue, publicQuestion, readTextDraft, setBQuestionsOf, setBRemaining } from "@/lib/kaushal-attempts";
import { setAResult } from "@/lib/kaushal-rules";
import { requireUser } from "@/lib/session";

export default async function KaushalSitting({ params }: { params: Promise<{ id: string; attemptId: string }> }) {
  const user = await requireUser();
  const { id, attemptId } = await params;
  if (!user.employeeId) notFound();
  const attempt = await db.kaushalAttempt.findFirst({ where: { id: attemptId, employeeId: user.employeeId, courseId: id } });
  if (!attempt) notFound();
  // Finished: the course's Kaushal page shows how it went.
  if (attempt.status === "SUBMITTED") redirect(`/learn/courses/${id}/kaushal`);
  // Not inside a sitting the supervisor has released: the questions are not shown.
  if (!await mayContinue(attempt)) redirect(`/learn/courses/${id}/kaushal`);

  const marks = setAResult(attempt.setAResult as { score: number; total: number } | null);
  const started = attempt.setBStartedAt;
  const remaining = setBRemaining(started);
  return <main className="container">
    <KaushalPlayer attemptId={attempt.id} courseId={id} initial={{
      phase: attempt.status === "SET_A" ? "A" : started ? "B" : "B_intro",
      setA: { questions: dealtOf(attempt).map(publicQuestion), savedAnswers: readDraft(attempt.setADraft), savedAt: attempt.setADraftSavedAt?.getTime() ?? 0 },
      setB: { questions: setBQuestionsOf(attempt), savedAnswers: readTextDraft(attempt.setBDraft), savedAt: attempt.setBDraftSavedAt?.getTime() ?? 0, remainingSeconds: remaining },
      setAResult: marks ? { percent: marks.percent, score: marks.score, total: marks.total } : null,
    }} />
  </main>;
}
