import { ScanFace } from "lucide-react";
import { UserRole } from "@prisma/client";
import { setAssessmentProctored, setProctorMode, setProctorThreshold } from "@/actions/proctor";
import { AdminHero } from "@/components/admin-ui";
import { PhotoCheckButton } from "@/components/photo-check-button";
import { ProctorModeButton } from "@/components/stopped-test-actions";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { listRefs, listSessions, proctorConfig, proctorConfigured, proctoredAssessmentIds, otherFlags, REASON_WORDS, type ProctorConfig, type SessionRow } from "@/lib/proctor";
import { settleStopped, stoppedAndWaiting } from "@/lib/assessment-attempts";
import { STOPPED_MESSAGE } from "@/lib/proctor-stopped";
import { hasRole, requireRole } from "@/lib/session";

/** Green only for a sitting that was really watched: grey before it begins, amber while its phone is silent. */
function light(s: SessionRow) {
  if (s.colour === "green" && s.status === "created") return "grey";
  return s.colour === "green" && s.silent ? "amber" : s.colour;
}

/** Proctoring for LMS tests: which tests are proctored, photos waiting, and every proctored sitting. */
export default async function ProctoringAdminPage() {
  const user = await requireRole(UserRole.ADMIN);
  if (!proctorConfigured()) {
    return <main className="container">
      <AdminHero icon={ScanFace} title="Proctoring" subtitle="Camera checks during tests." />
      <section className="card"><p>Proctoring is not set up on this server: PROCTOR_URL and PROCTOR_API_KEY are not set.</p></section>
    </main>;
  }

  let config: ProctorConfig | null = null;
  let sessions: SessionRow[] = [];
  let waiting = 0;
  let proctored = new Set<string>();
  let failed = false;
  try {
    [config, sessions, waiting, proctored] = await Promise.all([
      proctorConfig(),
      listSessions(200),
      listRefs({ status: "pending", limit: 1000 }).then((r) => r.length),
      proctoredAssessmentIds(),
    ]);
  } catch {
    failed = true;
  }
  const assessments = await db.assessment.findMany({
    where: { status: "ACTIVE", course: { status: "PUBLISHED", isActive: true } },
    select: { id: true, title: true, kind: true, version: true, course: { select: { title: true } } },
    orderBy: [{ course: { title: "asc" } }, { kind: "desc" }, { title: "asc" }],
  });
  const superAdmin = hasRole(user, "SUPER_ADMIN");
  const enforcing = config?.mode === "enforce";
  // Which stopped tests still need someone. Settled first: a phone that went away never told LMS about its stop.
  const ended = sessions.filter((s) => s.status === "ended").map((s) => s.test_id);
  const open = await db.assessmentAttempt.findMany({ where: { id: { in: ended }, status: "IN_PROGRESS" }, select: { id: true } });
  await settleStopped(open.map((a) => a.id));
  const undecided = new Set((await db.assessmentAttempt.findMany({ where: { id: { in: ended }, ...stoppedAndWaiting }, select: { id: true } })).map((a) => a.id));
  // Those first, then the newest.
  sessions = [...sessions.filter((s) => undecided.has(s.test_id)), ...sessions.filter((s) => !undecided.has(s.test_id))];

  return <main className="container">
    <AdminHero icon={ScanFace} title="Proctoring" subtitle="Camera checks during tests: the right person, alone, staying on the test." />
    {failed && <p className="notice">The proctoring service did not answer. Please try again in a minute.</p>}

    <section className="card">
      <h2>How it runs now</h2>
      {enforcing
        ? <p><strong>Tests are stopped for violations.</strong> The person is told &ldquo;{STOPPED_MESSAGE}&rdquo; and cannot start the test again until you allow a retake or accept their answers below.</p>
        : <p><strong>Watch only.</strong> Every check is made and recorded, and the person sees the warnings, but nothing stops a test. A sitting that would have been stopped shows red below with the reason.</p>}
      <p>{enforcing ? "A test is stopped" : "Once switched on, a test is stopped"} when the person:</p>
      <ul>
        <li>moves away from the test a third time, or once for over 10 seconds. Another app, another page, going out of the camera&apos;s view and covering the camera all count; under 5 seconds does not;</li>
        <li>has another person in the picture who is still there 10 seconds after the warning;</li>
        <li>is not the person in their photo: a photo is taken about every 30 seconds, and two running do not match;</li>
        <li>has the camera off for over 30 seconds.</li>
      </ul>
      <p className="muted">The same rules apply to every test RDC proctors, Campus Recruitment included.</p>
      <p>A <strong>mobile phone seen in the camera</strong> warns the person and shows the sitting in red with the photo. It never stops a test, because it can be wrong: look at the photo.</p>
      <p className="muted">Something opened over the test, a lost network, a head turn that did not come through and a missing photo are only noted, never a reason to stop.</p>
      {config && superAdmin && <ProctorModeButton action={setProctorMode} enforcing={enforcing} />}
      {config && <form action={setProctorThreshold} className="picker-tools">
        <label>Match threshold<br /><input type="number" name="threshold" step="0.01" min="0.2" max="0.8" defaultValue={config.threshold.toFixed(3)} disabled={!superAdmin} /></label>
        {superAdmin && <button type="submit" className="secondary">Save threshold</button>}
        <span className="muted">How alike two photos of a face are: 1 is the same picture, near 0 is different people. At or above this counts as the same person. The makers of the face software publish 0.363.</span>
      </form>}
      <p>LMS photos are used without approval. <a href={withBase("/learn/test-photo/approvals")}>Audit the photos in use{waiting ? ` (${waiting} waiting for a check)` : ""}</a></p>
      <p className="muted">A new LMS photo is saved only if it shows one clear face. Photos saved earlier were never checked; this goes through all of them once.</p>
      <PhotoCheckButton />
    </section>

    <section className="card">
      <h2>Proctored tests</h2>
      <p className="muted">Live tests only. Switching one on affects attempts started after that.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Course</th><th>Test</th><th>Proctored</th></tr></thead>
        <tbody>{assessments.map((a) => {
          const on = proctored.has(a.id);
          return <tr key={a.id}>
            <td>{a.course.title}</td>
            <td>{a.title} <span className="muted">{a.kind === "FINAL" ? "Final" : "Module"} v{a.version}</span></td>
            <td><form action={setAssessmentProctored}>
              <input type="hidden" name="assessmentId" value={a.id} />
              <input type="hidden" name="proctored" value={on ? "off" : "on"} />
              <button type="submit" className={on ? "" : "secondary"} disabled={failed}>{on ? "On: switch off" : "Off: switch on"}</button>
            </form></td>
          </tr>;
        })}</tbody>
      </table></div>
      {assessments.length === 0 && <p>No live tests.</p>}
    </section>

    <section className="card">
      <h2>Proctored sittings</h2>
      {undecided.size > 0 && <p className="message error-box" role="status"><strong>{undecided.size} stopped test{undecided.size === 1 ? "" : "s"} waiting for you.</strong> Open {undecided.size === 1 ? "it" : "each one"} to allow a retake or accept the answers.</p>}
      <div className="table-wrap"><table>
        <thead><tr><th></th><th>Person</th><th>Test</th><th>Started</th><th>State</th><th>Notes</th></tr></thead>
        <tbody>{sessions.map((s) => <tr key={s.id}>
          <td><span className={`proctor-dot ${light(s)}`} title={light(s)} /></td>
          <td><a href={withBase(`/admin/proctoring/${s.id}`)}><strong>{s.name ?? "-"}</strong></a><br /><span className="muted">{s.person_id}</span></td>
          <td>{s.test_name ?? "-"}</td>
          <td>{s.started_at ? formatIst(new Date(s.started_at)) : <span className="muted">not started</span>}</td>
          <td>{s.status === "created" ? "not started" : s.status === "ended" ? <><strong>stopped</strong>{undecided.has(s.test_id) && <><br /><a href={withBase(`/admin/proctoring/${s.id}`)}>Decide</a></>}</> : s.status}{s.mode === "watch" ? <span className="muted"> (watch)</span> : null}</td>
          <td>{s.silent ? <div><strong>Nothing heard from the phone</strong> since {formatIst(new Date(s.last_seen_at!))}</div> : null}
            {s.would_end ? <strong>Would have stopped: {REASON_WORDS[s.would_end] ?? s.would_end}</strong> : null}
            {s.end_reason ? <strong>Stopped: {REASON_WORDS[s.end_reason] ?? s.end_reason}</strong> : null}
            {otherFlags(s).map((f) => <div key={f} className="muted">{REASON_WORDS[f] ?? f}</div>)}</td>
        </tr>)}</tbody>
      </table></div>
      {!failed && sessions.length === 0 && <p>No proctored sittings yet.</p>}
    </section>
  </main>;
}
