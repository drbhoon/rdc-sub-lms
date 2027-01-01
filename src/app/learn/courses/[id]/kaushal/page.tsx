import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { KaushalStartButton } from "@/components/kaushal-start-button";
import { withBase } from "@/lib/base-path";
import { formatIst } from "@/lib/ist";
import { kaushalStanding, viewOf } from "@/lib/kaushal-attempts";
import { RETAKE_AFTER_DAYS } from "@/lib/kaushal-plan";
import { KAUSHAL_NAME, NOT_QUALIFIED_MESSAGE, SET_A, SET_B, VERDICT_LABEL } from "@/lib/kaushal-rules";
import { requireUser } from "@/lib/session";

export default async function KaushalScoreModule({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  if (!user.employeeId) notFound();
  const standing = await kaushalStanding(user.employeeId, id);
  if (!standing) notFound();
  const name = KAUSHAL_NAME[standing.type];
  const views = standing.attempts.map(viewOf);
  const scoring = views.some((view) => view.verdict === "evaluating");
  const stopped = standing.attempts.filter((attempt) => attempt.proctorStoppedAt);
  const lastEnd = standing.attempts.reduce<Date | null>((latest, attempt) => {
    const end = attempt.proctorStoppedAt ?? attempt.submittedAt;
    return end && (!latest || end > latest) ? end : latest;
  }, null);
  const retakeOn = standing.usedUp && lastEnd ? new Date(lastEnd.getTime() + RETAKE_AFTER_DAYS * 24 * 60 * 60 * 1000) : null;

  return <main className="container kaushal-page">
    {scoring && <AutoRefresh />}
    <p><Link href={`/learn/courses/${id}`}>← Back to the course</Link></p>
    <section className="card">
      <div className="badge-row"><span className="badge">Kaushal Score Module</span></div>
      <h1>{name}</h1>
      <p className="muted">The certification test for {standing.courseTitle}. It follows the course module and its self assessment.</p>
      <ul className="requirement-list">
        <li><strong>Set A</strong>: {SET_A.questions} multiple-choice questions, each with its own time. Pass mark {SET_A.passPercent}%. Counts {SET_A.weight * 100}% of the final score.</li>
        <li><strong>Set B</strong>: {SET_B.questions} scenario questions answered in your own words, typed or spoken, in 20 minutes. Opens only if you pass Set A. Pass mark {SET_B.passPercent}%. Counts {SET_B.weight * 100}%.</li>
        <li>Both sets are taken in one sitting, on your own, whenever you are ready. The test is <strong>proctored</strong>: your camera watches, and breaking the rules stops the test with no result.</li>
        <li>You are certified when you pass both sets. Your colour comes from the final score: Green 76.7% (23 of 30) and above, Yellow 63% to 76.7%, Red below. Green is final; otherwise a new attempt opens 30 days after your last test.</li>
      </ul>

      {standing.locked.length > 0 && <>
        <h2>Not open yet</h2>
        <p className="muted">Finish the course module first. Still to do:</p>
        <ul className="requirement-list">{standing.locked.map((item) => <li key={item}>{item}</li>)}</ul>
      </>}
      {standing.inProgress && <>
        <p className="message">You have a test in progress. Carry on where you left off.</p>
        <KaushalStartButton courseId={id} label="Resume" />
      </>}
      {standing.canStart && <>
        <p className="message">Your test is open. Sit somewhere quiet, with your face clearly visible to the camera, and begin when you are ready.</p>
        <KaushalStartButton courseId={id} label={standing.attempts.length ? "Start another attempt" : "Start Kaushal certification"} />
      </>}
      {standing.green && <p className="message">You are <strong>Green</strong> in {name}. Well done: this function is complete.</p>}
      {standing.locked.length === 0 && !standing.inProgress && !standing.passed && !standing.usedUp && standing.bankSize === 0 &&
        <p className="message error-box">Set A questions have not been loaded for this assessment yet. Please contact HR.</p>}
      {standing.usedUp && <p className="message">You have used your attempt. {retakeOn ? `A new attempt opens on ${formatIst(retakeOn)}.` : "A new attempt opens 30 days after your last test."}</p>}
    </section>

    {views.length > 0 && <section className="card">
      <h2>Your results</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Date</th><th>Set A</th><th>Set B</th><th>Final</th><th>Result</th><th /></tr></thead>
        <tbody>{views.map((view) => <tr key={view.id}>
          <td>{formatIst(view.takenAt)}</td>
          <td>{view.setA ? `${view.setA.percent}%` : "—"}</td>
          <td>{view.setB ? `${view.setB.percent}%` : view.verdict === "not_qualified" ? "Not offered" : "—"}</td>
          <td>{view.final !== null ? `${view.final}%` : "—"}</td>
          <td><span className="badge">{VERDICT_LABEL[view.verdict]}</span></td>
          <td>{view.verdict === "pass" && <a className="button secondary" href={withBase(`/api/kaushal/${view.id}/certificate`)}>Certificate</a>}</td>
        </tr>)}</tbody>
      </table></div>
      {views.some((view) => view.verdict === "not_qualified") && <p className="muted">{NOT_QUALIFIED_MESSAGE}</p>}
      {stopped.length > 0 && <p className="muted">{stopped.length === 1 ? "One test was" : `${stopped.length} tests were`} stopped by the proctor for breaking the rules and {stopped.length === 1 ? "has" : "have"} no result.</p>}
      {views.some((view) => view.verdict === "evaluating") && <p className="muted">Set B is being scored. This page updates by itself.</p>}
      {views.some((view) => view.verdict === "eval_failed") && <p className="muted">Scoring is taking longer than usual. HR has been alerted and will rescore it.</p>}
    </section>}
  </main>;
}
