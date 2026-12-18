import { AssessmentKind, AssessmentStatus, type CourseGrading } from "@prisma/client";

/** Every version of a quiz that learners have sat: the live one and the ones it replaced. Never a draft. */
const SAT_VERSIONS = { in: [AssessmentStatus.ACTIVE, AssessmentStatus.INACTIVE] };
import { db } from "@/lib/db";
import { computeCourseGrade, type CourseGrade, type GradingScheme } from "./course-grading";

/**
 * Loads what the course-result rules need and hands it to computeCourseGrade.
 * Every screen that shows a course result — admin, teacher, learner, the Excel
 * export — goes through here, so they cannot disagree about a learner's score.
 */

export type CourseModule = { id: string; label: string };

export function schemeFromRow(row: Pick<CourseGrading, "teacherAssessmentEnabled" | "teacherWeight" | "finalWeight" | "moduleWeights" | "overallPassPercent" | "passMarks"> | null): GradingScheme | null {
  if (!row) return null;
  const raw = row.moduleWeights && typeof row.moduleWeights === "object" && !Array.isArray(row.moduleWeights)
    ? row.moduleWeights as Record<string, unknown>
    : {};
  const moduleWeights: Record<string, number> = {};
  for (const [id, weight] of Object.entries(raw)) moduleWeights[id] = Number(weight) || 0;
  const marks = row.passMarks && typeof row.passMarks === "object" && !Array.isArray(row.passMarks) ? row.passMarks as Record<string, unknown> : {};
  const passMarks: Record<string, number> = {};
  for (const [key, mark] of Object.entries(marks)) passMarks[key] = Number(mark);
  return {
    teacherAssessmentEnabled: row.teacherAssessmentEnabled,
    teacherWeight: row.teacherWeight,
    finalWeight: row.finalWeight,
    moduleWeights,
    overallPassPercent: row.overallPassPercent,
    passMarks,
  };
}

/**
 * A course's modules, numbered the way the learner sees them: published
 * content in upload order, named by its first lesson.
 */
export async function courseModules(courseId: string): Promise<CourseModule[]> {
  const contents = await db.courseContent.findMany({
    where: { courseId, isPublished: true },
    include: { lessons: { orderBy: { order: "asc" }, take: 1, select: { title: true } } },
    orderBy: { version: "asc" },
  });
  return contents.map((content, index) => ({
    id: content.id,
    label: `Module ${index + 1}: ${content.lessons[0]?.title ?? content.originalName}`,
  }));
}

export type LearnerGrade = {
  grade: CourseGrade;
  teacherEvaluation: { score: number; comments: string; updatedAt: Date } | null;
};

export type CourseGrades = {
  scheme: GradingScheme;
  modules: CourseModule[];
  byEmployee: Map<string, LearnerGrade>;
};

/**
 * Every listed learner's course result, or null when the course has no
 * weighted scheme yet.
 *
 * Scores are each learner's LAST submitted attempt on a module's quiz (or on
 * the final), across EVERY version of it: when a test is taken again (an admin
 * allows another attempt) the new result replaces the old, even if the old was higher. Uploading a new version of a quiz
 * retires the old one, but what learners scored on it is still theirs: a result
 * that dropped it would show blanks for people who had passed. The certificate
 * uses the same figures, so a result and a certificate never disagree.
 */
export async function loadCourseGrades(courseId: string, employeeIds: string[]): Promise<CourseGrades | null> {
  const grading = await db.courseGrading.findUnique({ where: { courseId } });
  const scheme = schemeFromRow(grading);
  if (!scheme) return null;

  const [modules, assessments, submitted, evaluations] = await Promise.all([
    courseModules(courseId),
    db.assessment.findMany({
      where: { courseId, status: SAT_VERSIONS },
      select: { id: true, kind: true, courseContentId: true },
    }),
    employeeIds.length
      ? db.assessmentAttempt.findMany({
        where: {
          status: "SUBMITTED",
          employeeId: { in: employeeIds },
          assessment: { courseId, status: SAT_VERSIONS },
        },
        select: { assessmentId: true, employeeId: true, scorePercent: true },
        // Oldest first, so the last one written below is the latest.
        orderBy: [{ submittedAt: "asc" }, { startedAt: "asc" }],
      })
      : Promise.resolve([]),
    employeeIds.length
      ? db.teacherEvaluation.findMany({ where: { courseId, employeeId: { in: employeeIds } } })
      : Promise.resolve([]),
  ]);

  const assessmentById = new Map(assessments.map((assessment) => [assessment.id, assessment]));
  const moduleScores = new Map<string, Record<string, number>>();
  const finalScores = new Map<string, number>();
  for (const row of submitted) {
    const assessment = assessmentById.get(row.assessmentId);
    if (!assessment) continue;
    if (assessment.kind === AssessmentKind.FINAL) {
      finalScores.set(row.employeeId, row.scorePercent);
    } else if (assessment.courseContentId) {
      const scores = moduleScores.get(row.employeeId) ?? {};
      scores[assessment.courseContentId] = row.scorePercent;
      moduleScores.set(row.employeeId, scores);
    }
  }
  const evaluationByEmployee = new Map(evaluations.map((evaluation) => [evaluation.employeeId, evaluation]));

  const byEmployee = new Map<string, LearnerGrade>();
  for (const employeeId of employeeIds) {
    const evaluation = evaluationByEmployee.get(employeeId) ?? null;
    byEmployee.set(employeeId, {
      grade: computeCourseGrade({
        scheme,
        modules,
        moduleScores: moduleScores.get(employeeId) ?? {},
        teacherScore: evaluation?.score ?? null,
        finalScore: finalScores.get(employeeId) ?? null,
      }),
      teacherEvaluation: evaluation ? { score: evaluation.score, comments: evaluation.comments, updatedAt: evaluation.updatedAt } : null,
    });
  }
  return { scheme, modules, byEmployee };
}
