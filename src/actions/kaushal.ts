"use server";

import { UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import { parseAssessmentRows } from "@/lib/assessment-import";
import { db } from "@/lib/db";
import { requeueScoring, scoreSetB } from "@/lib/kaushal-attempts";
import { KAUSHAL_NAME, isKaushalType } from "@/lib/kaushal-rules";
import { requireRole } from "@/lib/session";
import { readTabularFile } from "@/lib/tabular-import";

type ActionState = { message?: string };

/** Which Kaushal certification a course carries: it then gets the Kaushal Score Module after its course module. */
export async function setCourseKaushalType(_: ActionState, formData: FormData): Promise<ActionState> {
  const actor = await requireRole(UserRole.ADMIN);
  const courseId = String(formData.get("courseId") ?? "");
  const value = String(formData.get("kaushalType") ?? "");
  if (value && !isKaushalType(value)) return { message: "Choose one of the three Kaushal certifications, or none." };
  const course = await db.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!course) return { message: "Course not found." };
  await db.course.update({ where: { id: courseId }, data: { kaushalType: value || null } });
  await audit(actor.id, "COURSE_KAUSHAL_TYPE_SET", "Course", courseId, { kaushalType: value || null });
  revalidatePath("/", "layout");
  return { message: value ? `This course now carries the ${KAUSHAL_NAME[value as keyof typeof KAUSHAL_NAME]} certification.` : "This course has no Kaushal certification." };
}

/** Replace one certification's Set A question bank with an uploaded Excel or CSV file. Tests in progress keep the questions they were dealt. */
export async function uploadKaushalBank(_: ActionState, formData: FormData): Promise<ActionState> {
  const actor = await requireRole(UserRole.ADMIN);
  const type = String(formData.get("type") ?? "");
  if (!isKaushalType(type)) return { message: "Choose which Kaushal certification this bank is for." };
  const file = formData.get("file");
  if (!(file instanceof File)) return { message: "Select the question file (Excel or CSV)." };
  try {
    const questions = parseAssessmentRows(await readTabularFile(file));
    await db.$transaction(async (tx) => {
      await tx.kaushalQuestion.deleteMany({ where: { type } });
      await tx.kaushalQuestion.createMany({
        data: questions.map((q) => ({
          type, srNo: q.order, question: q.questionText, optionA: q.optionA, optionB: q.optionB, optionC: q.optionC, optionD: q.optionD,
          correctOption: q.correctOption, timeSeconds: q.timeSeconds,
        })),
      });
    });
    await audit(actor.id, "KAUSHAL_BANK_UPLOADED", "KaushalQuestion", type, { count: questions.length });
    revalidatePath("/admin/kaushal");
    return { message: `${KAUSHAL_NAME[type]}: ${questions.length} Set A questions loaded. Each attempt is dealt 30 of them at random.` };
  } catch (error) {
    return { message: error instanceof Error ? error.message : "The question file could not be read." };
  }
}

/** HR allows one more attempt, as a retest: the learner can start another from their course page. */
export async function allowKaushalRetest(formData: FormData): Promise<void> {
  const actor = await requireRole(UserRole.ADMIN);
  const attemptId = String(formData.get("attemptId") ?? "");
  const attempt = await db.kaushalAttempt.findUnique({ where: { id: attemptId }, select: { id: true, enrollmentId: true, type: true, candidateName: true } });
  if (!attempt?.enrollmentId) return;
  const enrollment = await db.enrollment.findUnique({ where: { id: attempt.enrollmentId }, select: { id: true, kaushalAttemptsAllowed: true, _count: { select: { kaushalAttempts: true } } } });
  if (!enrollment) return;
  const allowed = Math.max(enrollment.kaushalAttemptsAllowed, enrollment._count.kaushalAttempts + 1);
  await db.enrollment.update({ where: { id: enrollment.id }, data: { kaushalAttemptsAllowed: allowed } });
  await audit(actor.id, "KAUSHAL_RETEST_ALLOWED", "Enrollment", enrollment.id, { attemptId, type: attempt.type, name: attempt.candidateName, attemptsAllowed: allowed });
  revalidatePath("/admin/kaushal");
}

/** HR presses Re-evaluate: Set B is scored again from the stored answers. */
export async function reevaluateKaushal(formData: FormData): Promise<void> {
  const actor = await requireRole(UserRole.ADMIN);
  const attemptId = String(formData.get("attemptId") ?? "");
  if (!(await requeueScoring(attemptId))) return;
  await audit(actor.id, "KAUSHAL_REEVALUATED", "KaushalAttempt", attemptId);
  after(() => scoreSetB(attemptId));
  revalidatePath("/admin/kaushal");
}
