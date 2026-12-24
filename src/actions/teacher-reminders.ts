"use server";

import { UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { loadTeacherReminderPlan, sendTeacherReminders } from "@/lib/teacher-assessment-reminder-run";

type ActionState = { message?: string };

/** A second press within this long is stopped, so a double click cannot e-mail every teacher twice. */
const COOLDOWN_MINUTES = 10;

/**
 * One click: e-mail every teacher who has not yet submitted the Teacher assessment for their learners.
 *
 * With a course it reminds that course's teachers; without one, the teachers of every live course that has the
 * Teacher assessment switched on. A teacher with nothing outstanding gets nothing, and a teacher with learners
 * on several courses gets one e-mail, not one per course. Admin only.
 */
export async function remindTeachers(_: ActionState, formData: FormData): Promise<ActionState> {
  const actor = await requireRole(UserRole.ADMIN);
  const courseId = String(formData.get("courseId") ?? "").trim() || null;

  const recent = await db.auditLog.findFirst({
    where: { action: "TEACHER_ASSESSMENT_REMINDERS_SENT", entityId: courseId, createdAt: { gt: new Date(Date.now() - COOLDOWN_MINUTES * 60_000) } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (recent) {
    const minutes = Math.max(1, Math.round((Date.now() - recent.createdAt.getTime()) / 60_000));
    return { message: `Reminders were already sent ${minutes} minute${minutes === 1 ? "" : "s"} ago. Please wait ${COOLDOWN_MINUTES} minutes before sending them again.` };
  }

  const plan = await loadTeacherReminderPlan(courseId ?? undefined);
  if (!plan.coursesChecked) {
    return { message: courseId ? "The Teacher assessment is not switched on for this course, so there is nothing to remind teachers about." : "No live course has the Teacher assessment switched on." };
  }
  const unassigned = plan.unassigned.length
    ? ` ${plan.unassigned.reduce((sum, item) => sum + item.count, 0)} learner(s) have no teacher who can assess them (${plan.unassigned.map((item) => item.title).join(", ")}); assign a teacher to those courses.`
    : "";
  if (!plan.targets.length) {
    return { message: plan.learnersPending ? `Nobody could be reminded.${unassigned}` : "Nothing to remind: every learner has been assessed." };
  }

  const result = await sendTeacherReminders(plan);
  if (result.smtpOff) return { message: "E-mail is not set up on this server, so no reminders were sent." };
  // Nothing went out: say so, and leave the button free to try again (the wait is counted from the log entry).
  if (!result.sent.length) return { message: `No reminder could be sent. Could not e-mail: ${result.failed.join(", ")}.${unassigned}` };
  const reached = new Set(result.sent.map((teacher) => teacher.userId));
  await audit(actor.id, "TEACHER_ASSESSMENT_REMINDERS_SENT", "Course", courseId ?? undefined, {
    scope: courseId ? "one course" : "all courses", teachersReminded: result.sent.map((teacher) => teacher.name), couldNotEmail: result.failed,
    learners: plan.waiting.filter((learner) => learner.teachers.some((teacher) => reached.has(teacher.userId))).map((learner) => ({ name: learner.name, employeeCode: learner.employeeCode, course: learner.courseTitle })),
    remindedTeacherIds: result.sent.map((teacher) => teacher.userId),
  });
  revalidatePath("/admin/reminders");
  const failed = result.failed.length ? ` Could not e-mail: ${result.failed.join(", ")}.` : "";
  return { message: `Reminder sent to ${result.sent.length} teacher${result.sent.length === 1 ? "" : "s"}; ${plan.learnersPending} learner${plan.learnersPending === 1 ? " is" : "s are"} still to be assessed.${failed}${unassigned}` };
}

/** One click for one learner: e-mail whoever can assess them, about them only. Admin only. */
export async function remindTeacherOfLearner(_: ActionState, formData: FormData): Promise<ActionState> {
  const actor = await requireRole(UserRole.ADMIN);
  const enrollmentId = String(formData.get("enrollmentId") ?? "");
  const enrollment = await db.enrollment.findUnique({ where: { id: enrollmentId }, select: { courseId: true } });
  if (!enrollment) return { message: "That learner is no longer on the course." };

  const recent = await db.auditLog.findFirst({
    where: { action: "TEACHER_ASSESSMENT_LEARNER_REMINDER_SENT", entityId: enrollmentId, createdAt: { gt: new Date(Date.now() - COOLDOWN_MINUTES * 60_000) } },
    select: { id: true },
  });
  if (recent) return { message: `Already reminded. Wait ${COOLDOWN_MINUTES} minutes to send again.` };

  const plan = await loadTeacherReminderPlan(enrollment.courseId, enrollmentId);
  if (!plan.waiting.length) return { message: "Nothing to remind: this learner is not waiting for an assessment." };
  if (!plan.targets.length) return { message: "No teacher on this course can assess this learner. Assign one first." };
  const result = await sendTeacherReminders(plan);
  if (result.smtpOff) return { message: "E-mail is not set up on this server, so nothing was sent." };
  if (!result.sent.length) return { message: `Could not e-mail ${result.failed.join(", ")}. Try again.` };
  await audit(actor.id, "TEACHER_ASSESSMENT_LEARNER_REMINDER_SENT", "Enrollment", enrollmentId, {
    teachersReminded: result.sent.map((teacher) => teacher.name), couldNotEmail: result.failed, remindedTeacherIds: result.sent.map((teacher) => teacher.userId),
  });
  revalidatePath("/admin/reminders");
  return { message: `Sent to ${result.sent.map((teacher) => teacher.name).join(", ")}.${result.failed.length ? ` Could not e-mail ${result.failed.join(", ")}.` : ""}` };
}
