import { BellRing } from "lucide-react";
import Link from "next/link";
import { UserRole } from "@prisma/client";
import { remindTeacherOfLearner, remindTeachers } from "@/actions/teacher-reminders";
import { ActionForm } from "@/components/action-form";
import { AdminHero } from "@/components/admin-ui";
import { ACTIVITY_DAYS, activityCutoff } from "@/lib/activity-log";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { requireRole } from "@/lib/session";
import { lastReminded, type SentReminder } from "@/lib/teacher-assessment-reminder";
import { loadTeacherReminderPlan } from "@/lib/teacher-assessment-reminder-run";

/** More rows than this is not a list to work through; the search and the course filter narrow it. */
const SHOW_LIMIT = 300;

/** Every learner still waiting for a Teacher assessment, on every course that has it switched on, with one click to remind their teacher. */
export default async function OneClickReminderPage({ searchParams }: { searchParams: Promise<{ q?: string; course?: string }> }) {
  const viewer = await requireRole(UserRole.ADMIN);
  const isSuperAdmin = viewer.roles.some((grant) => grant.role === UserRole.SUPER_ADMIN);
  const { q, course } = await searchParams;
  const search = (q ?? "").trim().slice(0, 100);

  const [plan, log] = await Promise.all([
    loadTeacherReminderPlan(),
    db.auditLog.findMany({
      where: { action: { in: ["TEACHER_ASSESSMENT_REMINDERS_SENT", "TEACHER_ASSESSMENT_LEARNER_REMINDER_SENT"] }, createdAt: { gte: activityCutoff() } },
      select: { action: true, entityId: true, metadata: true, createdAt: true },
    }),
  ]);
  const sent: SentReminder[] = log.map((row) => {
    const ids = (row.metadata as { remindedTeacherIds?: unknown } | null)?.remindedTeacherIds;
    const one = row.action === "TEACHER_ASSESSMENT_LEARNER_REMINDER_SENT";
    return { at: row.createdAt, courseId: one ? null : row.entityId, learnerOf: one ? row.entityId : null, teacherIds: Array.isArray(ids) ? ids.map(String) : null };
  });

  const courses = [...new Map(plan.waiting.map((row) => [row.courseId, row.courseTitle])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const courseId = courses.some(([id]) => id === course) ? course! : "";
  const inCourse = plan.waiting.filter((row) => !courseId || row.courseId === courseId);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = inCourse.filter((row) => {
    const text = [row.name, row.employeeCode, row.courseTitle, row.classroomName ?? "", ...row.teachers.map((teacher) => teacher.name)].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const filtered = Boolean(search || courseId);
  // A Super Admin can open the Teacher assessment itself; an Admin who does not teach the course gets its results page.
  const assessmentPage = (id: string) => (isSuperAdmin ? `/teacher/courses/${id}#teacher-assessment` : `/admin/courses/${id}?view=assessments#teacher-reminder`);

  return <main className="container wide">
    <AdminHero icon={BellRing} title="One Click Reminder" subtitle="Learners whose teacher has not yet submitted the Teacher assessment. One click e-mails the teacher." />
    <section className="card">
      {!plan.coursesChecked && <p>No live course has the Teacher assessment switched on. It is switched on in a course&apos;s Assessments page.</p>}
      {plan.coursesChecked > 0 && !plan.waiting.length && <p>Nothing to remind: every learner has been assessed.</p>}
      {plan.waiting.length > 0 && <>
        <form className="employee-search" method="get" role="search">
          <input type="search" name="q" defaultValue={search} placeholder="Search a learner, employee code, teacher or classroom" aria-label="Search learners waiting" maxLength={100} />
          <select name="course" defaultValue={courseId} aria-label="Course">
            <option value="">All courses</option>
            {courses.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select>
          <button type="submit">Search</button>
          {filtered && <a className="button secondary" href={withBase("/admin/reminders")}>Clear</a>}
        </form>
        <div className="reminder-all">
          <p><strong>{inCourse.length}</strong> learner{inCourse.length === 1 ? "" : "s"} waiting{courseId ? " on this course" : ` on ${courses.length} course${courses.length === 1 ? "" : "s"}`}.
            <span className="muted"> Each teacher gets one e-mail listing all their learners who are waiting.</span></p>
          <ActionForm key={courseId} action={remindTeachers} submitLabel={courseId ? "Remind all teachers of this course" : "Remind all teachers"}>
            <input type="hidden" name="courseId" value={courseId} />
          </ActionForm>
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>Learner</th><th>Course</th><th>Classroom</th><th>Teacher</th><th>Last reminded</th><th>Reminder</th></tr></thead>
          <tbody>
            {shown.slice(0, SHOW_LIMIT).map((row) => {
              const at = lastReminded(row, sent);
              return <tr key={row.enrollmentId}>
                <td><strong>{row.name}</strong><br /><span className="muted">{row.employeeCode}</span></td>
                <td><Link href={assessmentPage(row.courseId)} title="Open the Teacher assessment">{row.courseTitle}</Link></td>
                <td>{row.classroomName ?? <span className="muted">None</span>}</td>
                <td>{row.teachers.length ? row.teachers.map((teacher) => teacher.name).join(", ") : <span className="error">No teacher can assess</span>}</td>
                <td>{at ? formatIst(at) : <span className="muted">Not in the last {ACTIVITY_DAYS} days</span>}</td>
                <td>{row.teachers.length
                  ? <ActionForm action={remindTeacherOfLearner} submitLabel="Remind" buttonClassName="small" className="reminder-row"><input type="hidden" name="enrollmentId" value={row.enrollmentId} /></ActionForm>
                  : <Link href={`/admin/courses/${row.courseId}?view=classrooms`}>Assign a teacher</Link>}</td>
              </tr>;
            })}
            {!shown.length && <tr><td colSpan={6}>No learner matches.</td></tr>}
          </tbody>
        </table></div>
        {shown.length > SHOW_LIMIT && <p className="muted">The first {SHOW_LIMIT} of {shown.length} are shown. Search or choose a course to see the rest.</p>}
      </>}
    </section>
  </main>;
}
