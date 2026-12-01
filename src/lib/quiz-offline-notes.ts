import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";

export type QuizOfflineNote = { by: string; at: string };

/**
 * For each module with no live quiz, who took its quiz offline and when.
 *
 * A module can only be left with no live quiz by someone pressing "Take
 * offline" (uploading always leaves one live), so an administrator who finds a
 * quiz off can see here who did it instead of guessing. Keyed by module id.
 */
export async function loadQuizOfflineNotes(courseId: string): Promise<Record<string, QuizOfflineNote>> {
  const quizzes = await db.assessment.findMany({
    where: { courseId, courseContentId: { not: null }, kind: "MODULE" },
    select: { id: true, courseContentId: true, status: true },
  });
  const liveModules = new Set(quizzes.filter((quiz) => quiz.status === "ACTIVE").map((quiz) => quiz.courseContentId));
  const moduleOf = new Map(quizzes.map((quiz) => [quiz.id, quiz.courseContentId as string]));
  if (!quizzes.length) return {};
  const rows = await db.auditLog.findMany({
    where: { entityType: "Assessment", action: "ASSESSMENT_INACTIVE", entityId: { in: [...moduleOf.keys()] } },
    orderBy: { createdAt: "desc" },
    include: { actor: { select: { email: true, employee: { select: { name: true } } } } },
  });
  const notes: Record<string, QuizOfflineNote> = {};
  for (const row of rows) {
    const moduleId = row.entityId ? moduleOf.get(row.entityId) : undefined;
    if (!moduleId || liveModules.has(moduleId) || notes[moduleId]) continue;
    notes[moduleId] = { by: row.actor?.employee?.name ?? row.actor?.email ?? "someone", at: formatIst(row.createdAt) };
  }
  return notes;
}
