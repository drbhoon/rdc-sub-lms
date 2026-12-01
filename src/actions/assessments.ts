"use server";

import { AssessmentKind, AssessmentStatus, Prisma, UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { parseAssessmentRows } from "@/lib/assessment-import";
import { selectAttemptQuestions } from "@/lib/assessment-selection";
import { requireCourseBuilder } from "@/lib/course-access";
import { db } from "@/lib/db";
import { decideQuizStatusChange } from "@/lib/quiz-status";
import { emptyAttempts, loadFinalAttempts, loadFinalSchedules, sittingForEnrollment } from "@/lib/final-schedule";
import { requireRole, requireUser } from "@/lib/session";
import { readTabularFile } from "@/lib/tabular-import";

type ActionState = { message?: string };

const uploadSchema = z.object({
  courseId: z.string().min(1),
  courseContentId: z.string().min(1, "Select which module this quiz belongs to."),
  title: z.string().trim().min(3).max(150).default("Course Assessment"),
  passPercentage: z.coerce.number().int().min(1).max(100),
  timeLimitMinutes: z.coerce.number().int().min(1).max(480),
  questionsPerAttempt: z.coerce.number().int().min(1).max(200),
});

/**
 * A quiz belongs to one module. "One quiz per course" meant a second
 * module's quiz could not go ACTIVE without knocking the first one out —
 * every course-wide "only one" check below is scoped to (courseId,
 * courseContentId) rather than courseId alone, so module 1's and module 2's
 * quizzes run independently.
 */
export async function uploadAssessment(_: ActionState, formData: FormData): Promise<ActionState> {
  const courseId = String(formData.get("courseId") ?? "");
  const actor = await requireCourseBuilder(courseId);
  const file = formData.get("file");
  if (!(file instanceof File)) return { message: "Select an assessment CSV or Excel file." };
  const parsed = uploadSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { message: parsed.error.issues[0].message };
  const { courseContentId } = parsed.data;
  const targetModule = await db.courseContent.findFirst({ where: { id: courseContentId, courseId, isPublished: true } });
  if (!targetModule) return { message: "Selected module was not found on this course." };

  try {
    const rows = await readTabularFile(file);
    const questions = parseAssessmentRows(rows);
    // No floor: some courses genuinely only have a handful of questions to
    // test (Dr Bhoon, 2026-08-22) — a fixed course, say, with 10 real MCQs,
    // should not be forced to pad a bank to 50 just to activate. The ceiling
    // stays; it exists to catch a wrong file being uploaded, not to enforce a
    // training minimum.
    if (questions.length > 200) {
      throw new Error("A new assessment question bank cannot exceed 200 questions.");
    }
    if (parsed.data.questionsPerAttempt > questions.length) {
      throw new Error(`Questions offered per attempt cannot exceed the ${questions.length} questions in this bank.`);
    }
    const latest = await db.assessment.aggregate({ where: { courseId, courseContentId }, _max: { version: true } });
    const version = (latest._max.version ?? 0) + 1;
    const replacedIds: string[] = [];
    const assessment = await db.$transaction(async (tx) => {
      // Remember what this upload replaces, so the audit trail can say what it switched off.
      const replaced = await tx.assessment.findMany({ where: { courseId, courseContentId, status: AssessmentStatus.ACTIVE }, select: { id: true } });
      replacedIds.push(...replaced.map((item) => item.id));
      await tx.assessment.updateMany({ where: { courseId, courseContentId, status: AssessmentStatus.ACTIVE }, data: { status: AssessmentStatus.INACTIVE } });
      return tx.assessment.create({
        data: {
          courseId,
          courseContentId,
          title: parsed.data.title,
          passPercentage: parsed.data.passPercentage,
          shuffleQuestions: formData.get("shuffleQuestions") === "on",
          questionsPerAttempt: parsed.data.questionsPerAttempt,
          timeLimitSeconds: parsed.data.timeLimitMinutes * 60,
          version,
          status: AssessmentStatus.ACTIVE,
          showLeaderboard: formData.get("showLeaderboard") === "on",
          questions: {
            create: questions.map((question) => ({
              order: question.order,
              questionText: question.questionText,
              optionA: question.optionA,
              optionB: question.optionB,
              optionC: question.optionC,
              optionD: question.optionD,
              correctOption: question.correctOption,
              timeSeconds: question.timeSeconds,
            })),
          },
        },
      });
    });
    await audit(actor.id, "ASSESSMENT_UPLOADED", "Assessment", assessment.id, { courseId, courseContentId, replacedAssessmentIds: replacedIds, questionCount: questions.length, questionsPerAttempt: parsed.data.questionsPerAttempt, fileName: file.name, timeLimitMinutes: parsed.data.timeLimitMinutes, shuffleQuestions: formData.get("shuffleQuestions") === "on" });
    revalidatePath(`/admin/courses/${courseId}`);
    revalidatePath(`/teacher/courses/${courseId}`);
    revalidatePath(`/learn/courses/${courseId}`);
    return { message: `Assessment v${version} activated for this module with a ${questions.length}-question bank; each attempt offers ${parsed.data.questionsPerAttempt}.` };
  } catch (error) {
    return { message: error instanceof Error ? error.message : "Assessment upload failed." };
  }
}

export async function setAssessmentStatus(formData: FormData) {
  const assessmentId = String(formData.get("assessmentId") ?? "");
  const status = String(formData.get("status") ?? "") as AssessmentStatus;
  if (status !== AssessmentStatus.ACTIVE && status !== AssessmentStatus.INACTIVE) throw new Error("Invalid assessment status.");
  const assessment = await db.assessment.findUniqueOrThrow({ where: { id: assessmentId } });
  // Putting a quiz live or taking it offline decides what learners can sit, so it is an administrator's call,
  // not a teacher's (a teacher still uploads the quiz itself).
  const actor = await requireRole(UserRole.ADMIN);
  // What the page showed as this module's live quiz when it was drawn. A click from a page that is out of
  // date (someone else has changed the module since) is not acted on: the page just redraws with the truth.
  const expectedLiveId = String(formData.get("expectedLiveId") ?? "");
  const outcome = await db.$transaction(async (tx) => {
    // Same module only — a different module's quiz is a different quiz and is untouched by this one.
    // Same KIND too: the final and a legacy whole-course quiz both have no module, and switching one on
    // must not switch the other off.
    const live = await tx.assessment.findMany({ where: { courseId: assessment.courseId, courseContentId: assessment.courseContentId, kind: assessment.kind, status: AssessmentStatus.ACTIVE }, select: { id: true }, orderBy: { version: "desc" } });
    const decision = decideQuizStatusChange({ target: status, assessmentId, assessmentIsActive: assessment.status === AssessmentStatus.ACTIVE, expectedLiveId, currentLiveId: live[0]?.id ?? "" });
    if (decision !== "apply") return { decision, switchedOff: [] as string[] };
    const switchedOff = status === AssessmentStatus.ACTIVE ? live.map((item) => item.id) : [];
    if (switchedOff.length) await tx.assessment.updateMany({ where: { id: { in: switchedOff } }, data: { status: AssessmentStatus.INACTIVE } });
    await tx.assessment.update({ where: { id: assessmentId }, data: { status } });
    return { decision, switchedOff };
  });
  if (outcome.decision === "apply") {
    await audit(actor.id, `ASSESSMENT_${status}`, "Assessment", assessmentId, { courseId: assessment.courseId, courseContentId: assessment.courseContentId, switchedOffAssessmentIds: outcome.switchedOff });
  }
  revalidatePath(`/admin/courses/${assessment.courseId}`);
  revalidatePath(`/teacher/courses/${assessment.courseId}`);
  revalidatePath(`/learn/courses/${assessment.courseId}`);
}

/**
 * A course can now have several active quizzes at once (one per module), so
 * the learner page hands back the SPECIFIC assessment they picked rather than
 * "the" course id and leaving this to guess which one. courseId is derived
 * from the assessment itself, not trusted from the form.
 */
export async function startAssessment(formData: FormData) {
  const assessmentId = String(formData.get("assessmentId") ?? "");
  const user = await requireRole(UserRole.LEARNER);
  if (!user.employeeId) redirect("/unauthorized");
  const assessment = await db.assessment.findFirst({
    where: { id: assessmentId, status: AssessmentStatus.ACTIVE },
    include: { course: true, _count: { select: { questions: true } } },
  });
  if (!assessment || assessment.course.status !== "PUBLISHED") redirect("/unauthorized");
  const enrollment = await db.enrollment.findUnique({
    where: { employeeId_courseId: { employeeId: user.employeeId, courseId: assessment.courseId } },
  });
  if (!enrollment) redirect("/unauthorized");
  if (assessment._count.questions === 0) redirect(`/learn/courses/${assessment.courseId}`);
  const offeredCount = Math.min(assessment.questionsPerAttempt ?? assessment._count.questions, assessment._count.questions);

  // The final is not like a module quiz. It opens only when an admin has
  // scheduled the learner's classroom, and each learner has one attempt (more
  // only if an admin allows). This is the check that holds for a doctored
  // request as well as for the page: the Start button is just a convenience.
  if (assessment.kind === AssessmentKind.FINAL) {
    const [schedules, attempts] = await Promise.all([
      loadFinalSchedules(assessment.courseId),
      loadFinalAttempts(assessment.id, assessment.timeLimitSeconds, [user.employeeId]),
    ]);
    const summary = attempts.get(user.employeeId) ?? emptyAttempts;
    const sitting = sittingForEnrollment(enrollment, schedules, summary);
    // Part-way through already: carry on with that attempt, never start another.
    if (sitting.state === "RESUME" && summary.resumable) redirect(`/learn/courses/${assessment.courseId}/assessment/${summary.resumable.id}`);
    if (sitting.state !== "OPEN") redirect(`/learn/courses/${assessment.courseId}`);
  }

  const latest = await db.assessmentAttempt.aggregate({
    where: { assessmentId: assessment.id, employeeId: user.employeeId },
    _max: { attemptNumber: true },
  });
  let attempt;
  try {
    attempt = await db.assessmentAttempt.create({
      data: {
        assessmentId: assessment.id,
        employeeId: user.employeeId,
        enrollmentId: enrollment.id,
        attemptNumber: (latest._max.attemptNumber ?? 0) + 1,
        totalQuestions: offeredCount,
      },
    });
  } catch (error) {
    // Two clicks at once both read the same latest number; the unique key on
    // (assessment, learner, attempt number) lets only one of them through. For
    // the final that is what keeps "one attempt" true: the other click is sent
    // to the attempt that won instead of making a second.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await db.assessmentAttempt.findFirst({
        where: { assessmentId: assessment.id, employeeId: user.employeeId, status: "IN_PROGRESS" },
        orderBy: { startedAt: "desc" },
        select: { id: true },
      });
      redirect(existing ? `/learn/courses/${assessment.courseId}/assessment/${existing.id}` : `/learn/courses/${assessment.courseId}`);
    }
    throw error;
  }
  redirect(`/learn/courses/${assessment.courseId}/assessment/${attempt.id}`);
}

const answerSchema = z.object({
  questionId: z.string(),
  selectedOption: z.enum(["A", "B", "C", "D"]).nullable(),
  timeSpentSeconds: z.number().int().min(0).max(3600),
});

export type AssessmentSubmitState = { message?: string; scorePercent?: number; passed?: boolean };

export async function submitAssessment(_: AssessmentSubmitState, formData: FormData): Promise<AssessmentSubmitState> {
  const user = await requireUser();
  if (!user.employeeId) return { message: "Learner profile required." };
  const attemptId = String(formData.get("attemptId") ?? "");
  const rawAnswers = String(formData.get("answers") ?? "[]");
  const attempt = await db.assessmentAttempt.findUnique({
    where: { id: attemptId },
    include: { assessment: { include: { questions: true } }, enrollment: true },
  });
  if (!attempt || attempt.employeeId !== user.employeeId) return { message: "Assessment attempt not found." };
  if (attempt.status === "SUBMITTED") return { message: "This attempt has already been submitted.", scorePercent: attempt.scorePercent, passed: attempt.passed };

  let decoded: unknown;
  try {
    decoded = JSON.parse(rawAnswers);
  } catch {
    return { message: "Assessment answers could not be read." };
  }
  const parsed = z.array(answerSchema).safeParse(decoded);
  if (!parsed.success) return { message: "Assessment answers could not be read." };
  const offeredQuestions = selectAttemptQuestions(
    attempt.assessment.questions,
    attempt.id,
    attempt.totalQuestions || attempt.assessment.questions.length,
    attempt.assessment.shuffleQuestions,
  );
  const questionMap = new Map(offeredQuestions.map((question) => [question.id, question]));
  const answers = parsed.data.filter((answer) => questionMap.has(answer.questionId));
  const seen = new Set<string>();
  const normalized = answers.filter((answer) => {
    if (seen.has(answer.questionId)) return false;
    seen.add(answer.questionId);
    return true;
  });
  const correctAnswers = normalized.filter((answer) => {
    const question = questionMap.get(answer.questionId);
    return Boolean(answer.selectedOption && question && answer.selectedOption === question.correctOption);
  }).length;
  const totalQuestions = offeredQuestions.length;
  const scorePercent = totalQuestions ? Math.round((correctAnswers / totalQuestions) * 1000) / 10 : 0;
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - attempt.startedAt.getTime()) / 1000));
  const timeTakenSeconds = Math.min(elapsedSeconds, attempt.assessment.timeLimitSeconds);
  const passed = scorePercent >= attempt.assessment.passPercentage;

  await db.$transaction(async (tx) => {
    for (const answer of normalized) {
      const question = questionMap.get(answer.questionId)!;
      await tx.assessmentAnswer.upsert({
        where: { attemptId_questionId: { attemptId, questionId: answer.questionId } },
        update: {
          selectedOption: answer.selectedOption,
          isCorrect: Boolean(answer.selectedOption && answer.selectedOption === question.correctOption),
          timeSpentSeconds: answer.timeSpentSeconds,
          answeredAt: new Date(),
        },
        create: {
          attemptId,
          questionId: answer.questionId,
          selectedOption: answer.selectedOption,
          isCorrect: Boolean(answer.selectedOption && answer.selectedOption === question.correctOption),
          timeSpentSeconds: answer.timeSpentSeconds,
        },
      });
    }
    await tx.assessmentAttempt.update({
      where: { id: attemptId },
      data: { status: "SUBMITTED", correctAnswers, totalQuestions, scorePercent, timeTakenSeconds, passed, submittedAt: new Date() },
    });
  });
  if (attempt.enrollment) revalidatePath(`/learn/courses/${attempt.enrollment.courseId}`);
  return { message: passed ? `Passed with ${scorePercent}%.` : `Submitted with ${scorePercent}%.`, scorePercent, passed };
}
