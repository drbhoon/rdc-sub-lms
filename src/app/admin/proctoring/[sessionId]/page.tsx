import { notFound } from "next/navigation";
import { ScanFace } from "lucide-react";
import { UserRole } from "@prisma/client";
import { AdminHero } from "@/components/admin-ui";
import { StoppedTestActions } from "@/components/stopped-test-actions";
import { readDraft } from "@/lib/assessment-draft";
import { settleStopped } from "@/lib/assessment-attempts";
import { db } from "@/lib/db";
import { withBase } from "@/lib/base-path";
import { formatIst } from "@/lib/ist";
import { ProctorError, otherFlags, REASON_WORDS, sessionDetail, type SessionDetail } from "@/lib/proctor";
import { hasRole, requireRole } from "@/lib/session";

// To the second: a timeline is read second by second.
const clock = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true });
const at = (value: string) => clock.format(new Date(value));

const TRIGGER_WORDS: Record<string, string> = {
  start: "Start selfie", turn_a: "Head turn 1", turn_b: "Head turn 2", random: "Random check", reselfie: "Second photo", second_person: "Second person", away: "Nobody in view?", phone_seen: "Mobile phone seen",
};

const EVENT_WORDS: Record<string, string> = {
  started: "Started", match: "Face matched", mismatch: "Face did not match", start_mismatch: "Start selfie did not match",
  liveness_failed: "Head-turn check failed", would_block: "Would have been blocked", blocked: "Blocked",
  would_end: "Would have been stopped", ended: "Stopped", app_switch: "Left the test", app_switch_short: "Left the test briefly",
  out_of_view: "Out of the camera's view", out_of_view_short: "Out of the camera's view briefly", away_unconfirmed: "The device saw nobody; the photo shows a face",
  face_unclear: "No clear face in the check photos", released: "Let go on by an administrator",
  camera_off: "Camera off", camera_off_short: "Camera off briefly", offline: "Offline", offline_short: "Offline briefly",
  no_face: "No face in view", no_face_long: "No face for over 30 s", second_person: "Second person", reselfie_missed: "The second photo never came",
  finished: "Test submitted", reopened: "Page opened again (a reload, or another tab)",
  not_watched: "Camera checks never started", no_contact: "Nothing heard from the phone", no_photos: "No check photos arriving",
  camera_unavailable: "No working camera", check_failed: "Start photos could not be sent", start_face_unclear: "No single clear face in the start photos",
  first_clear_face: "First clear face, used for comparing from here on", reselfie_not_sent: "A second photo could not be sent",
  detector_unavailable: "This phone cannot count faces itself; the server does it from small photos", face_back: "Face back in view",
  phone_seen: "Mobile phone seen", phone_check_on: "Looking for mobile phones (time for one look)", phone_check_light: "Looking for mobile phones with the lighter detector: slow device (time for one look)", phone_check_unavailable: "This device cannot look for mobile phones", focus_lost: "Something else open over or beside the test",
  second_person_unconfirmed: "Phone saw a second person; the photo did not show one",
};

function detailText(detail: Record<string, unknown>) {
  const parts: string[] = [];
  if (typeof detail.trigger === "string") parts.push(TRIGGER_WORDS[detail.trigger] ?? detail.trigger);
  if ("score" in detail && detail.score === null) parts.push("no face in the photo");
  if (typeof detail.try === "number") parts.push(`try ${detail.try}`);
  if (typeof detail.flagged === "string") parts.push(`flagged: ${REASON_WORDS[detail.flagged] ?? detail.flagged}`);
  if (typeof detail.ms === "number") parts.push(`${(detail.ms / 1000).toFixed(1)} s`);
  if (typeof detail.score === "number") parts.push(`score ${detail.score.toFixed(3)}`);
  if (typeof detail.count === "number") parts.push(`#${detail.count}`);
  if (typeof detail.faces === "number") parts.push(`${detail.faces} faces`);
  if (typeof detail.matched === "number" && detail.matched) parts.push(`${detail.matched} check photos matched`);
  if (typeof detail.seconds === "number") parts.push(`${detail.seconds} s`);
  if (typeof detail.why === "string" && detail.why) parts.push(detail.why);
  if (detail.by === "timeout") parts.push("closed by itself: the test was never submitted here");
  if (typeof detail.reason === "string") parts.push(REASON_WORDS[detail.reason] ?? detail.reason);
  return parts.join(", ");
}

export default async function ProctorSessionPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const viewer = await requireRole(UserRole.ADMIN);
  const { sessionId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) notFound();
  let data: SessionDetail;
  try {
    data = await sessionDetail(sessionId);
  } catch (error) {
    if (error instanceof ProctorError && error.status === 404) notFound();
    return <main className="container"><p className="notice">The proctoring service did not answer. Please try again in a minute.</p></main>;
  }
  const s = data.session;
  if (s.status === "ended") await settleStopped([s.test_id]);
  const attempt = s.status === "ended"
    ? await db.assessmentAttempt.findUnique({ where: { id: s.test_id }, select: { employeeId: true, status: true, submittedAt: true, scorePercent: true, passed: true, draftAnswers: true, totalQuestions: true } })
    : null;
  const usesLmsPhoto = data.reference?.source === "profile";

  return <main className="container">
    <AdminHero icon={ScanFace} title={s.name ?? s.person_id} subtitle={`${s.test_name ?? "Test"} · ${s.person_id}`} />
    <section className="card">
      <p><span className={`proctor-dot ${s.status === "created" && s.colour === "green" ? "grey" : s.colour}`} /> <strong>{s.status === "created" ? "not started" : s.status === "ended" ? "stopped" : s.status}</strong> {s.mode === "watch" && <span className="muted">(watch only: nothing was stopped)</span>}</p>
      {s.would_end && <p><strong>Would have been stopped:</strong> {REASON_WORDS[s.would_end] ?? s.would_end}</p>}
      {s.end_reason && <p><strong>Stopped:</strong> {REASON_WORDS[s.end_reason] ?? s.end_reason}</p>}
      {otherFlags(s).length > 0 && <p>Also noted: {otherFlags(s).map((f) => REASON_WORDS[f] ?? f).join("; ")}</p>}
      <p className="muted">Started {s.started_at ? formatIst(new Date(s.started_at)) : "-"}; ended {s.ended_at ? formatIst(new Date(s.ended_at)) : "-"}. Threshold {s.threshold.toFixed(3)}. {data.consent ? `Consent given ${formatIst(new Date(data.consent.accepted_at))} (notice ${data.consent.notice_version}).` : "No consent recorded."} {s.reference_id ? "" : "No usable photo of the person: compared with the start selfie."}</p>
      {attempt?.status === "STOPPED" && !attempt.submittedAt && <>
        <p><strong>This test waits for your decision.</strong> Until then they cannot start it again. Look at the photos and the timeline first.</p>
        <StoppedTestActions sessionId={s.id} learner={s.name ?? s.person_id} answered={Object.keys(readDraft(attempt.draftAnswers)).length}
          ownTest={attempt.employeeId === viewer.employeeId && !hasRole(viewer, UserRole.SUPER_ADMIN)} />
      </>}
      {attempt?.status === "STOPPED" && attempt.submittedAt && <p><strong>Retake allowed</strong> on {formatIst(attempt.submittedAt)}.</p>}
      {attempt?.status === "SUBMITTED" && <p><strong>Answers accepted:</strong> {attempt.scorePercent}%, {attempt.passed ? "passed" : "not passed"}.</p>}
      <p><a href={withBase("/admin/proctoring")}>Back to proctoring</a></p>
    </section>
    <section className="card">
      <h2>Photos</h2>
      {data.photo_hours && data.frames.length > 0 && <p className="muted">Photos taken during a test are deleted {data.photo_hours} hours after they are taken. Their results and the timeline stay.</p>}
      {s.reference_id && <div className="proctor-row"><img className="proctor-photo" src={withBase(`/api/proctor/image?ref=${s.reference_id}`)} alt={usesLmsPhoto ? "LMS photo" : "Test photo"} /><div><strong>{usesLmsPhoto ? "LMS photo" : "Test photo"}</strong><p className="muted">What each photo below is compared with.</p></div></div>}
      <div className="proctor-frames">
        {data.frames.map((f) => <figure key={f.id}>
          {f.has_image ? <img src={withBase(`/api/proctor/image?frame=${f.id}`)} alt={TRIGGER_WORDS[f.trigger] ?? f.trigger} loading="lazy" /> : <div className="proctor-gone">Photo deleted</div>}
          <figcaption><strong>{TRIGGER_WORDS[f.trigger] ?? f.trigger}</strong><br />{at(f.at)}<br />
            {f.score != null ? `score ${f.score.toFixed(3)}` : "no score"}{f.decision === "unclear" ? " (face not clear)" : ""} · {f.face_count} face{f.face_count === 1 ? "" : "s"}</figcaption>
        </figure>)}
      </div>
      {data.frames.length === 0 && <p>No photos.</p>}
    </section>
    <section className="card">
      <h2>Timeline</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Time</th><th>What</th><th>Detail</th></tr></thead>
        <tbody>{data.events.map((e, i) => <tr key={i}><td>{at(e.at)}</td><td>{EVENT_WORDS[e.type] ?? e.type}</td><td>{detailText(e.detail)}</td></tr>)}</tbody>
      </table></div>
    </section>
  </main>;
}
