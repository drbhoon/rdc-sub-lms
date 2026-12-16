import { releaseKaushalSitting } from "@/actions/kaushal-sittings";
import { AutoRefresh } from "@/components/auto-refresh";
import { ConfirmFormButton } from "@/components/confirm-form-button";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { KAUSHAL_NAME, isKaushalType } from "@/lib/kaushal-rules";
import { finishedAttempts } from "@/lib/kaushal-sittings";
import { SITTING_LABEL, sittingState } from "@/lib/kaushal-supervision";
import { requireUser } from "@/lib/session";

const certification = (type: string | null) => (isKaushalType(type) ? KAUSHAL_NAME[type] : "Kaushal");

/** The supervising manager's page: the learners they are to watch, and the button that starts each one's test. */
export default async function SupervisePage() {
  const user = await requireUser();
  const rows = user.employeeId ? await db.kaushalSitting.findMany({
    where: { supervisorId: user.employeeId, cancelledAt: null, closesAt: { gte: new Date(new Date().getTime() - 30 * 86_400_000) } },
    include: {
      enrollment: {
        select: {
          employee: { select: { name: true, employeeCode: true, locationPlant: true } },
          course: { select: { title: true, kaushalType: true } },
        },
      },
    },
    orderBy: { opensAt: "asc" },
  }) : [];
  const finished = await finishedAttempts(rows.map((row) => row.attemptId));
  const sittings = rows.map((row) => ({ ...row, state: sittingState({ ...row, finished: Boolean(row.attemptId && finished.has(row.attemptId)) }) }));
  const live = sittings.filter((s) => s.state === "upcoming" || s.state === "waiting" || s.state === "released");
  const past = sittings.filter((s) => !live.includes(s)).reverse();

  return <main className="container">
    {live.length > 0 && <AutoRefresh seconds={20} />}
    <section className="card">
      <h1>Supervise tests</h1>
      <p className="muted">Press &ldquo;Start this learner&apos;s test&rdquo; only when the learner is ready and under your supervision. Stay with them until both Set A and Set B are handed in. The button works during the scheduled time.</p>
      {!live.length && <p className="message">You have no test to supervise at present.</p>}
      {live.length > 0 && <div className="table-wrap"><table>
        <thead><tr><th>Learner</th><th>Test</th><th>Scheduled</th><th>Where it stands</th><th>Action</th></tr></thead>
        <tbody>{live.map((s) => <tr key={s.id}>
          <td><strong>{s.enrollment.employee.name}</strong><br /><span className="muted">{s.enrollment.employee.employeeCode}{s.enrollment.employee.locationPlant ? `, ${s.enrollment.employee.locationPlant}` : ""}</span></td>
          <td>{certification(s.enrollment.course.kaushalType)}<br /><span className="muted">{s.enrollment.course.title}</span></td>
          <td>{formatIst(s.opensAt)}<br /><span className="muted">to {formatIst(s.closesAt)}{s.venue ? `, ${s.venue}` : ""}</span></td>
          <td><span className="badge">{s.state === "released" ? (s.attemptId ? "Test in progress" : "Started: learner can begin") : SITTING_LABEL[s.state]}</span></td>
          <td>
            {s.state === "waiting" && <ConfirmFormButton action={releaseKaushalSitting} fields={{ sittingId: s.id }} label="Start this learner's test"
              question={`Is ${s.enrollment.employee.name} ready and under your supervision? Their test will open now.`} />}
            {s.state === "upcoming" && <span className="muted">From {formatIst(s.opensAt)}</span>}
          </td>
        </tr>)}</tbody>
      </table></div>}
    </section>
    {past.length > 0 && <section className="card">
      <h2>Earlier, last 30 days</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Learner</th><th>Test</th><th>Scheduled</th><th>Outcome</th></tr></thead>
        <tbody>{past.map((s) => <tr key={s.id}>
          <td>{s.enrollment.employee.name}<br /><span className="muted">{s.enrollment.employee.employeeCode}</span></td>
          <td>{certification(s.enrollment.course.kaushalType)}</td>
          <td>{formatIst(s.opensAt)}</td>
          <td><span className="badge">{SITTING_LABEL[s.state]}</span></td>
        </tr>)}</tbody>
      </table></div>
    </section>}
  </main>;
}
