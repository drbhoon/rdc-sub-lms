"use server";

import { UserRole } from "@prisma/client";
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
  if (!result.sent) return { message: `No reminder could be sent. Could not e-mail: ${result.failed.join(", ")}.${unassigned}` };
  await audit(actor.id, "TEACHER_ASSESSMENT_REMINDERS_SENT", "Course", courseId ?? undefined, {
    scope: courseId ? "one course" : "all courses", teachers: result.sent, failed: result.failed.length, learnersPending: plan.learnersPending,
  });
  const failed = result.failed.length ? ` Could not e-mail: ${result.failed.join(", ")}.` : "";
  return { message: `Reminder sent to ${result.sent} teacher${result.sent === 1 ? "" : "s"}; ${plan.learnersPending} learner${plan.learnersPending === 1 ? " is" : "s are"} still to be assessed.${failed}${unassigned}` };
}
