import { ClipboardCheck, Plus } from "lucide-react";
import { UserRole } from "@prisma/client";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminHero } from "@/components/admin-ui";
import { formatIstDate } from "@/lib/ist";
import { requireRole } from "@/lib/session";
import { CYCLE_STATUS, TRACK_MENU, TRACK_NAME, isTrack } from "@/lib/trainee-report-rules";
import { listCycles } from "@/lib/trainee-report-service";

/** Monthly trainee reports for one track: HR starts a cycle, trainees upload through their own link, the AI evaluates after the last date, supervisors rate, and HR sends the results. */
export default async function TrackPage({ params }: { params: Promise<{ track: string }> }) {
  await requireRole(UserRole.ADMIN);
  const { track } = await params;
  if (!isTrack(track)) notFound();
  const cycles = await listCycles(track);

  return <main className="container">
    <AdminHero icon={ClipboardCheck} title={TRACK_MENU[track]} subtitle={`Each cycle sends ${TRACK_NAME[track]} trainees a link to upload their monthly report, then routes the AI evaluation to their supervisor.`}>
      <Link className="button hero-button" href={`/admin/assessments/${track}/new`}><Plus size={16} aria-hidden="true" /> New cycle</Link>
    </AdminHero>
    {cycles.length === 0 ? <section className="card"><p className="muted" style={{ textAlign: "center", margin: 0 }}>No cycles yet. Press <strong>New cycle</strong> to send the first links.</p></section> : <div className="table-wrap"><table className="tr-table">
      <thead><tr><th>Month</th><th>Trainees upload by</th><th>Supervisors rate by</th><th>Status</th><th>Uploaded</th><th>Evaluated</th><th>Rated</th><th>Red flags</th><th>Results sent</th></tr></thead>
      <tbody>
        {cycles.map((c) => {
          const status = CYCLE_STATUS[c.status] ?? CYCLE_STATUS.collecting;
          return <tr key={c.id}>
            <td><Link href={`/admin/assessments/${track}/${c.id}`}><strong>{c.periodLabel}</strong></Link></td>
            <td>{formatIstDate(c.submitBy)}</td><td>{formatIstDate(c.reviewBy)}</td>
            <td><span className={`tr-status tone-${status.tone}`}>{status.label}</span></td>
            <td>{c.submitted}/{c.total}</td><td>{c.evaluated}</td><td>{c.rated}</td>
            <td className={c.flagged ? "tr-red" : "muted"}>{c.flagged}</td><td>{c.resultsSent}</td>
          </tr>;
        })}
      </tbody>
    </table></div>}
  </main>;
}
