"use server";

import { CourseStatus, UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { eligibleTeacherWhere } from "@/lib/teacher-eligibility";
import { enrolTeachersAsPreview, removeTeacherPreviews } from "@/lib/teacher-preview";

type ActionState = { message?: string };

function refresh(courseId: string) {
  revalidatePath(`/admin/courses/${courseId}/learners`);
  revalidatePath(`/admin/courses/${courseId}/final`);
  revalidatePath(`/learn/courses/${courseId}`);
  revalidatePath("/learn/courses");
}

/**
 * Let a teacher take a course as a learner, to review it: the lessons, every quiz, the final and the feedback.
 *
 * The teacher is enrolled as a TEST learner (the same enrolment teachers already get on the courses they teach), so what
 * they do on the course never reaches the results table, the Excel downloads, the toppers or any count. The final
 * assessment is opened for them straight away: it normally opens only for a classroom an admin has scheduled, and a
 * teacher belongs to none. Admin only.
 */
export async function addTeacherTester(_: ActionState, formData: FormData): Promise<ActionState> {
  const actor = await requireRole(UserRole.ADMIN);
  const courseId = String(formData.get("courseId") ?? "");
  const userId = String(formData.get("userId") ?? "");
  if (!userId) return { message: "Choose a teacher." };

  const course = await db.course.findUnique({ where: { id: courseId }, select: { id: true, title: true, status: true } });
  if (!course) return { message: "Course not found." };
  if (course.status !== CourseStatus.PUBLISHED) return { message: "Publish this course before a teacher can take it as a learner." };

  const teacher = await db.user.findFirst({
    where: { ...eligibleTeacherWhere([userId]), employee: { is: { status: "ACTIVE" } } },
    select: { employeeId: true, email: true, employee: { select: { name: true, employeeCode: true } } },
  });
  if (!teacher?.employeeId) return { message: "That person is not an active teacher with an employee record." };

  const existing = await db.enrollment.findUnique({ where: { employeeId_courseId: { employeeId: teacher.employeeId, courseId } }, select: { id: true, isTeacherPreview: true } });
  if (existing && !existing.isTeacherPreview) return { message: `${teacher.employee?.name} is already on this course as a learner.` };

  if (!existing) await enrolTeachersAsPreview(courseId, [userId]);
  // Open the final for them; a second go is the same button on the final page as for any learner.
  await db.enrollment.updateMany({ where: { employeeId: teacher.employeeId, courseId, isTeacherPreview: true }, data: { finalAdminOpened: true } });
  await audit(actor.id, "TEACHER_ADDED_AS_TESTER", "Course", courseId, { teacher: `${teacher.employee?.name} (${teacher.employee?.employeeCode})`, alreadyOnCourse: Boolean(existing) });
  refresh(courseId);
  return { message: `${teacher.employee?.name} can now take "${course.title}" as a test learner, including the final assessment. Their scores will not appear in any report.` };
}

/** Take a teacher's test enrolment off the course. Their test progress and test scores go with it; no real learner is touched. */
export async function removeTeacherTester(formData: FormData): Promise<void> {
  const actor = await requireRole(UserRole.ADMIN);
  const enrollmentId = String(formData.get("enrollmentId") ?? "");
  const enrollment = await db.enrollment.findFirst({
    where: { id: enrollmentId, isTeacherPreview: true },
    select: { id: true, courseId: true, employee: { select: { name: true, employeeCode: true } } },
  });
  if (!enrollment) return;
  await db.$transaction((tx) => removeTeacherPreviews({ id: enrollment.id }, tx));
  await audit(actor.id, "TEACHER_TESTER_REMOVED", "Course", enrollment.courseId, { teacher: `${enrollment.employee.name} (${enrollment.employee.employeeCode})` });
  refresh(enrollment.courseId);
}
