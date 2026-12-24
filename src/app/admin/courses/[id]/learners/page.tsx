import { Users } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { AdminHero } from "@/components/admin-ui";
import { AllowAttemptButton } from "@/components/allow-attempt-button";
import { ConfirmFormButton } from "@/components/confirm-form-button";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Prisma, UserRole } from "@prisma/client";
import { addTeacherTester, removeTeacherTester } from "@/actions/teacher-testers";
import { LearnerRoster, type RosterRow } from "@/components/learner-roster";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { activeFinalAssessment, emptyAttempts, loadFinalAttempts, loadFinalSchedules, sittingForEnrollment } from "@/lib/final-schedule";
import { formatIstDate } from "@/lib/ist";
import { requireRole } from "@/lib/session";
import { eligibleTeacherWhere } from "@/lib/teacher-eligibility";
import { learnersOnly } from "@/lib/teacher-preview";
import { ScormResetButton } from "@/components/scorm-reset-button";
import { MAX_SCORM_ATTEMPTS, outcomeOf } from "@/lib/scorm-runtime";

/** More than this on one page is not a roster any more; the search narrows it. */
const PAGE_LIMIT = 2000;

const STATUSES = [
  ["", "All"],
  ["NOT_STARTED", "Not started"],
  ["IN_PROGRESS", "In progress"],
  ["COMPLETED", "Completed"],
] as const;

function learnerSearch(query: string): Prisma.EnrollmentWhereInput {
  if (!query) return {};
  const like = { contains: query, mode: Prisma.QueryMode.insensitive };
  return { employee: { OR: [{ name: like }, { employeeCode: like }, { email: like }, { designation: like }, { company: { name: like } }] } };
}

export default async function CourseLearnersPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; status?: string }>;
}) {
  const viewer = await requireRole(UserRole.ADMIN);
  const { id } = await params;
  const { q, status } = await searchParams;
  const query = (q ?? "").trim().slice(0, 100);
  const statusFilter = STATUSES.some(([value]) => value && value === status) ? status! : "";

  const course = await db.course.findUnique({
    where: { id },
    select: {
      id: true, title: true,
      contents: { where: { isPublished: true }, select: { lessons: { where: { approvedAt: { not: null } }, select: { id: true } } } },
    },
  });
  if (!course) notFound();
  const totalLessons = course.contents.reduce((sum, content) => sum + content.lessons.length, 0);

  const where: Prisma.EnrollmentWhereInput = {
    courseId: id,
    ...(statusFilter ? { status: statusFilter as "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED" } : {}),
    ...learnerSearch(query),
  };
  const [found, matchingLearners, total, previews] = await Promise.all([
    db.enrollment.findMany({
      where,
      include: {
        employee: { select: { name: true, employeeCode: true, email: true, company: { select: { name: true } } } },
        classroom: { select: { name: true } },
        progress: { select: { completedAt: true } },
        _count: { select: { assessmentAttempts: true } },
      },
      orderBy: { employee: { name: "asc" } },
      take: PAGE_LIMIT,
    }),
    db.enrollment.count({ where: { ...where, ...learnersOnly } }),
    db.enrollment.count({ where: { courseId: id, ...learnersOnly } }),
    // Teachers taking the course to test it. In the list above marked (Teacher), never in the learner count;
    // the table below has what only they need (opening the final, adding another).
    db.enrollment.findMany({
      where: { courseId: id, isTeacherPreview: true },
      select: {
        id: true, employeeId: true, status: true, classroomId: true, finalAttemptsAllowed: true, finalAdminOpened: true,
        employee: { select: { name: true, employeeCode: true } },
        progress: { select: { completedAt: true } },
      },
      orderBy: { employee: { name: "asc" } },
    }),
  ]);

  // Where each of them stands on the final, and who else could be added.
  const final = await activeFinalAssessment(id);
  const testerIds = previews.map((preview) => preview.employeeId);
  const [testerSchedules, testerAttempts, onCourse] = await Promise.all([
    loadFinalSchedules(id),
    final && testerIds.length ? loadFinalAttempts(final.id, final.timeLimitSeconds, testerIds) : new Map<string, typeof emptyAttempts>(),
    db.enrollment.findMany({ where: { courseId: id }, select: { employeeId: true } }),
  ]);
  const candidates = await db.user.findMany({
    where: { ...eligibleTeacherWhere(), employee: { is: { status: "ACTIVE" } }, employeeId: { notIn: onCourse.map((row) => row.employeeId) } },
    select: { id: true, email: true, employee: { select: { name: true, employeeCode: true } } },
    orderBy: { employee: { name: "asc" } },
    take: 500,
  });
  const finalFor = (preview: (typeof previews)[number]) => {
    if (!final) return { text: "No final assessment yet", button: null as string | null };
    const summary = testerAttempts.get(preview.employeeId) ?? emptyAttempts;
    const sitting = sittingForEnrollment(preview, testerSchedules, summary);
    const text = sitting.state === "RESUME" ? "In progress" : sitting.state === "USED" ? "Attempt used" : sitting.state === "OPEN" ? "Open" : "Not open";
    const button = summary.used >= preview.finalAttemptsAllowed ? "Allow another attempt" : sitting.state === "OPEN" || sitting.state === "RESUME" ? null : "Let them start now";
    return { text, button };
  };

  const enrollments = found.filter((enrollment) => !enrollment.isTeacherPreview);
  const teachersShown = found.length - enrollments.length;
  const rows: RosterRow[] = found.map((enrollment) => ({
    isTeacher: enrollment.isTeacherPreview,
    enrollmentId: enrollment.id,
    employeeId: enrollment.employeeId,
    name: enrollment.employee.name,
    employeeCode: enrollment.employee.employeeCode,
    email: enrollment.employee.email,
    company: enrollment.employee.company.name,
    classroom: enrollment.classroom?.name ?? null,
    enrolledOn: formatIstDate(enrollment.enrolledAt),
    status: enrollment.status,
    lessonsDone: enrollment.progress.filter((item) => item.completedAt).length,
    totalLessons,
    quizAttempts: enrollment._count.assessmentAttempts,
  }));

  // A SCORM course: who has used how many of their attempts, and a way to give them more.
  const scormLessons = await db.lesson.findMany({
    where: { type: "SCORM", content: { courseId: id } },
    select: { id: true, title: true },
  });
  const scormRows = scormLessons.length
    ? await db.scormAttempt.findMany({
        where: { lessonId: { in: scormLessons.map((lesson) => lesson.id) }, enrollmentId: { in: enrollments.map((enrollment) => enrollment.id) } },
        orderBy: [{ enrollmentId: "asc" }, { attemptNumber: "asc" }],
      })
    : [];
  const scormByLearner = new Map<string, typeof scormRows>();
  for (const attempt of scormRows) scormByLearner.set(`${attempt.enrollmentId}:${attempt.lessonId}`, [...(scormByLearner.get(`${attempt.enrollmentId}:${attempt.lessonId}`) ?? []), attempt]);

  const filtered = Boolean(query || statusFilter);
  return <main className="container">
    <p><Link href={`/admin/courses/${course.id}`}>&larr; Back to the course</Link></p>
    <AdminHero icon={Users} title={`${course.title}: enrolled learners`}
      subtitle={`${filtered ? `${matchingLearners} of ${total} learners match.` : `${total} learner${total === 1 ? "" : "s"} enrolled.`}${teachersShown ? ` Also listed: ${teachersShown} teacher${teachersShown === 1 ? "" : "s"} testing the course, not counted as ${teachersShown === 1 ? "a learner" : "learners"}.` : ""}${found.length >= PAGE_LIMIT ? ` Showing the first ${rows.length}; narrow the search to see the rest.` : ""}`} />

    <section className="card">
      <form className="employee-search" method="get" role="search">
        <input type="search" name="q" defaultValue={query} placeholder="Search by name, employee code, e-mail, company or designation" aria-label="Search learners" maxLength={100} />
        <select name="status" defaultValue={statusFilter} aria-label="Status">
          {STATUSES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="submit">Search</button>
        {filtered && <a className="button secondary" href={withBase(`/admin/courses/${course.id}/learners`)}>Clear</a>}
      </form>
      <LearnerRoster courseId={course.id} rows={rows} canViewAs={viewer.roles.some((grant) => grant.role === UserRole.SUPER_ADMIN)} />
    </section>

    {scormLessons.length > 0 && <section className="card">
      <h2>SCORM attempts</h2>
      <p className="muted">Each learner has {MAX_SCORM_ATTEMPTS} attempts; the course&apos;s own pass or fail is final. Reset gives someone two new attempts and keeps the old ones on record.</p>
      {scormLessons.map((lesson) => <div key={lesson.id} className="table-wrap">
        <table>
          <thead><tr><th>Learner</th><th>Attempts used</th><th>Best score</th><th>Result</th><th /></tr></thead>
          <tbody>
            {enrollments.map((enrollment) => {
              const attempts = (scormByLearner.get(`${enrollment.id}:${lesson.id}`) ?? []).filter((attempt) => !attempt.resetAt);
              const passed = attempts.some((attempt) => outcomeOf(attempt) === "passed");
              const last = attempts[attempts.length - 1];
              const best = attempts.reduce<number | null>((top, attempt) => (attempt.scoreRaw !== null && (top === null || attempt.scoreRaw > top) ? attempt.scoreRaw : top), null);
              if (!(scormByLearner.get(`${enrollment.id}:${lesson.id}`) ?? []).length) return null;
              return <tr key={enrollment.id}>
                <td>{enrollment.employee.name} <span className="muted">({enrollment.employee.employeeCode})</span></td>
                <td>{attempts.length} of {MAX_SCORM_ATTEMPTS}</td>
                <td>{best === null ? "-" : Math.round(best)}</td>
                <td>{passed ? "Passed" : last ? (last.finished ? "Failed" : "In progress") : "Reset"}</td>
                <td><ScormResetButton enrollmentId={enrollment.id} lessonId={lesson.id} name={enrollment.employee.name} passed={passed} /></td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>)}
    </section>}

    <section className="card">
      <h2>Teachers taking this course to review it</h2>
      <p className="muted">
        A teacher can take the course the way a learner does: the lessons, every quiz, the final assessment and the
        feedback. They are test learners, so nothing they do appears in the results, the Excel downloads, the toppers,
        the learner count or the reminders. They are marked (Teacher) in the list above. Teachers assigned to a course are placed here automatically.
      </p>
      {previews.length > 0 && <div className="table-wrap"><table>
        <thead><tr><th>Teacher</th><th>Lessons done</th><th>Final assessment</th><th></th></tr></thead>
        <tbody>
          {previews.map((preview) => {
            const standing = finalFor(preview);
            return <tr key={preview.id}>
              <td><strong>{preview.employee.name}</strong><br /><span className="muted">{preview.employee.employeeCode}</span></td>
              <td>{preview.progress.filter((item) => item.completedAt).length} of {totalLessons}</td>
              <td>{standing.text}</td>
              <td className="button-row">
                {standing.button && <AllowAttemptButton enrollmentId={preview.id} learner={preview.employee.name} label={standing.button} />}
                <ConfirmFormButton action={removeTeacherTester} fields={{ enrollmentId: preview.id }} label="Remove" question={`Take ${preview.employee.name} off this course? Their test progress and test scores are deleted. No real learner is affected.`} />
              </td>
            </tr>;
          })}
        </tbody>
      </table></div>}
      <ActionForm action={addTeacherTester} submitLabel="Add teacher to test the course">
        <input type="hidden" name="courseId" value={course.id} />
        <label>Teacher
          <select name="userId" defaultValue="" required>
            <option value="" disabled>Choose a teacher</option>
            {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.employee?.name ?? candidate.email} ({candidate.employee?.employeeCode ?? candidate.email})</option>)}
          </select>
        </label>
      </ActionForm>
    </section>
  </main>;
}
