import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { isSmtpConfigured, transport } from "@/lib/course-notifications";
import { eligibleTeacherWhere } from "@/lib/teacher-eligibility";
import { learnersOnly } from "@/lib/teacher-preview";
import {
  planTeacherReminders, teacherReminderMessage,
  type ReminderCourse, type ReminderPlan, type ReminderTeacher,
} from "@/lib/teacher-assessment-reminder";

/**
 * Who still owes a Teacher assessment, on one course or on every course that has one switched on.
 * Only live courses and learners still with the company count. With `enrollmentId`, only that learner.
 */
export async function loadTeacherReminderPlan(courseId?: string, enrollmentId?: string): Promise<ReminderPlan & { coursesChecked: number }> {
  const gradings = await db.courseGrading.findMany({
    where: { teacherAssessmentEnabled: true, course: { status: "PUBLISHED", isActive: true, ...(courseId ? { id: courseId } : {}) } },
    select: { course: { select: { id: true, title: true } } },
  });
  const courses = gradings.map((row) => row.course);
  if (!courses.length) return { targets: [], unassigned: [], learnersPending: 0, waiting: [], coursesChecked: 0 };
  const ids = courses.map((course) => course.id);

  const [enrollments, evaluations, courseTeachers, classrooms] = await Promise.all([
    db.enrollment.findMany({
      where: { courseId: { in: ids }, ...(enrollmentId ? { id: enrollmentId } : {}), ...learnersOnly, employee: { status: "ACTIVE" } },
      select: { id: true, enrolledAt: true, courseId: true, employeeId: true, employee: { select: { name: true, employeeCode: true } }, classroom: { select: { name: true, teacherUserId: true } } },
      orderBy: { employee: { name: "asc" } },
    }),
    db.teacherEvaluation.findMany({ where: { courseId: { in: ids } }, select: { courseId: true, employeeId: true } }),
    db.courseTeacher.findMany({ where: { courseId: { in: ids } }, select: { courseId: true, userId: true } }),
    db.classroom.findMany({ where: { courseId: { in: ids }, teacherUserId: { not: null } }, select: { courseId: true, teacherUserId: true } }),
  ]);

  const userIds = [...new Set(courseTeachers.map((row) => row.userId))];
  const users = userIds.length
    ? await db.user.findMany({ where: eligibleTeacherWhere(userIds), select: { id: true, email: true, employee: { select: { name: true, email: true } } } })
    : [];
  const teachers = new Map<string, ReminderTeacher>(users.map((user) => [user.id, { userId: user.id, name: user.employee?.name || user.email, email: user.employee?.email || user.email }]));

  const assessed = new Set(evaluations.map((row) => `${row.courseId}:${row.employeeId}`));
  const plannedCourses: ReminderCourse[] = courses.map((course) => ({
    id: course.id,
    title: course.title,
    teacherUserIds: courseTeachers.filter((row) => row.courseId === course.id).map((row) => row.userId),
    classroomOwnerIds: classrooms.filter((row) => row.courseId === course.id).map((row) => row.teacherUserId!),
    learners: enrollments.filter((row) => row.courseId === course.id).map((row) => ({
      enrollmentId: row.id,
      enrolledAt: row.enrolledAt,
      classroomName: row.classroom?.name ?? null,
      name: row.employee.name,
      employeeCode: row.employee.employeeCode,
      classroomTeacherUserId: row.classroom?.teacherUserId ?? null,
      assessed: assessed.has(`${course.id}:${row.employeeId}`),
    })),
  }));
  return { ...planTeacherReminders(plannedCourses, teachers), coursesChecked: courses.length };
}

const CONCURRENCY = 5;

/** E-mail every teacher in the plan, a few at a time. A teacher whose mail fails does not stop the others. */
export async function sendTeacherReminders(plan: ReminderPlan): Promise<{ sent: ReminderTeacher[]; failed: string[]; smtpOff: boolean }> {
  if (!isSmtpConfigured()) return { sent: [], failed: [], smtpOff: true };
  const mailer = transport();
  const sent: ReminderTeacher[] = [];
  const failed: string[] = [];
  for (let i = 0; i < plan.targets.length; i += CONCURRENCY) {
    await Promise.all(plan.targets.slice(i, i + CONCURRENCY).map(async (target) => {
      try {
        await mailer.sendMail({ from: env.SMTP_FROM, to: target.teacher.email, ...teacherReminderMessage(target, env.APP_URL) });
        sent.push(target.teacher);
      } catch (error) {
        console.error(`[teacher-reminder] could not e-mail ${target.teacher.email}:`, error instanceof Error ? error.message : error);
        failed.push(target.teacher.name);
      }
    }));
  }
  return { sent, failed, smtpOff: false };
}
