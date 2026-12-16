import { CalendarClock } from "lucide-react";
import { UserRole } from "@prisma/client";
import { cancelKaushalSitting } from "@/actions/kaushal-sittings";
import { AdminHero } from "@/components/admin-ui";
import { ConfirmFormButton } from "@/components/confirm-form-button";
import { KaushalScheduler } from "@/components/kaushal-scheduler";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { LEARNER_LIMIT, loadScheduleLearners } from "@/lib/kaushal-scheduling";
import { finishedAttempts } from "@/lib/kaushal-sittings";
import { SITTING_LABEL, sittingState } from "@/lib/kaushal-supervision";
import { requireRole } from "@/lib/session";

/** Kaushal tests are taken under supervision: HR schedules them here and picks the supervising manager. */
export default async function KaushalSittingsPage({ searchParams }: { searchParams: Promise<{ course?: string; q?: string }> }) {
  await requireRole(UserRole.ADMIN);
  const query = await searchParams;
  const search = (query.q ?? "").trim().slice(0, 100);
  const courses = await db.course.findMany({ where: { kaushalType: { not: null }, status: "PUBLISHED" }, select: { id: true, title: true }, orderBy: { title: "asc" } });
  const course = courses.find((c) => c.id === query.course) ?? courses[0] ?? null;

  const [list, rows] = await Promise.all([
    course ? loadScheduleLearners(course.id, search) : { learners: [], more: false },
    db.kaushalSitting.findMany({
      where: { cancelledAt: null, enrollment: { courseId: course?.id ?? "" } },
      include: {
        supervisor: { select: { name: true, locationPlant: true } },
        enrollment: { select: { employee: { select: { name: true, employeeCode: true } } } },
      },
      orderBy: { opensAt: "desc" },
      take: 200,
    }),
  ]);
  const finished = await finishedAttempts(rows.map((row) => row.attemptId));

  return <main className="container">
    <AdminHero icon={CalendarClock} title="Kaushal sittings" subtitle="The Kaushal test is taken under supervision. Schedule it here; it opens only when the supervising manager starts it from their own sign-in." />
    {!course ? <section className="card"><p>No published course carries a Kaushal certification yet. Set one up on the course&apos;s admin page.</p></section> : <>
      <section className="card">
        <h2>Schedule a sitting</h2>
        <form className="employee-search" method="get" role="search">
          <select name="course" defaultValue={course.id} aria-label="Course">{courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
          <input type="search" name="q" defaultValue={search} placeholder="Search by name or employee code" aria-label="Search learners" maxLength={100} />
          <button type="submit">Show</button>
        </form>
        {list.more && <p className="muted">Only the first {LEARNER_LIMIT} learners are listed. Search to find others.</p>}
        <KaushalScheduler key={course.id} courseId={course.id} learners={list.learners} />
      </section>

      <section className="card">
        <h2>Sittings</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Learner</th><th>Time</th><th>Venue</th><th>Supervisor</th><th>Where it stands</th><th>Action</th></tr></thead>
          <tbody>
            {rows.map((row) => {
              const state = sittingState({ ...row, finished: Boolean(row.attemptId && finished.has(row.attemptId)) });
              return <tr key={row.id}>
                <td><strong>{row.enrollment.employee.name}</strong><br /><span className="muted">{row.enrollment.employee.employeeCode}</span></td>
                <td>{formatIst(row.opensAt)}<br /><span className="muted">to {formatIst(row.closesAt)}</span></td>
                <td>{row.venue ?? <span className="muted">-</span>}</td>
                <td>{row.supervisor.name}<br /><span className="muted">{row.supervisor.locationPlant}</span></td>
                <td><span className="badge">{SITTING_LABEL[state]}</span>{row.releasedAt && <><br /><span className="muted">Started {formatIst(row.releasedAt)}</span></>}</td>
                <td>{state !== "done" && <ConfirmFormButton action={cancelKaushalSitting} fields={{ sittingId: row.id }} label="Cancel" className="secondary"
                  question={`Cancel the sitting of ${row.enrollment.employee.name} on ${formatIst(row.opensAt)}?`} />}</td>
              </tr>;
            })}
            {!rows.length && <tr><td colSpan={6} className="muted">Nothing scheduled yet.</td></tr>}
          </tbody>
        </table></div>
      </section>
    </>}
  </main>;
}
