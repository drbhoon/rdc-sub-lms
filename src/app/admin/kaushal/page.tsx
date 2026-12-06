import { Award } from "lucide-react";
import { UserRole } from "@prisma/client";
import Link from "next/link";
import { allowKaushalRetest, reevaluateKaushal, uploadKaushalBank } from "@/actions/kaushal";
import { ActionForm } from "@/components/action-form";
import { AdminHero } from "@/components/admin-ui";
import { AutoRefresh } from "@/components/auto-refresh";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { viewOf } from "@/lib/kaushal-attempts";
import { loadKaushalResults } from "@/lib/kaushal-results";
import { KAUSHAL_NAME, KAUSHAL_TYPES, SET_A, SET_B, VERDICT_LABEL, isKaushalType, type KaushalType } from "@/lib/kaushal-rules";
import { requireRole } from "@/lib/session";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Kaushal certification results for HR: who took which, how they scored, PDFs, Excel and ZIP, and the Set A question banks. */
export default async function KaushalResultsPage({ searchParams }: { searchParams: Promise<{ type?: string; from?: string; to?: string; q?: string }> }) {
  await requireRole(UserRole.ADMIN);
  const query = await searchParams;
  const type: KaushalType = isKaushalType(query.type) ? query.type : KAUSHAL_TYPES[0];
  const from = DAY.test(query.from ?? "") ? query.from! : "";
  const to = DAY.test(query.to ?? "") ? query.to! : "";
  const q = (query.q ?? "").trim();
  const [rows, bank] = await Promise.all([
    loadKaushalResults({ type, from, to, q }),
    db.kaushalQuestion.groupBy({ by: ["type"], _count: { _all: true } }),
  ]);
  const bankSize = new Map(bank.map((row) => [row.type, row._count._all]));
  const views = rows.map((row) => ({ row, view: viewOf(row) }));
  const finished = views.filter(({ row }) => row.status === "SUBMITTED");
  const params = new URLSearchParams({ type, ...(from && { from }), ...(to && { to }), ...(q && { q }) }).toString();
  const passed = finished.filter(({ view }) => view.verdict === "pass").length;

  return <main className="container">
    <AdminHero icon={Award} title="Kaushal results" subtitle={`Set A ${SET_A.questions} MCQs (pass ${SET_A.passPercent}%, weight ${SET_A.weight * 100}%) then Set B ${SET_B.questions} subjective questions (pass ${SET_B.passPercent}%, weight ${SET_B.weight * 100}%). PASS needs both.`}>
      <a className="button hero-button" href={withBase(`/api/kaushal/admin/export.xlsx?${params}`)}>Excel</a>
      <a className="button hero-button" href={withBase(`/api/kaushal/admin/export.zip?${params}`)}>PDFs (ZIP)</a>
    </AdminHero>
    {views.some(({ view }) => view.verdict === "evaluating") && <AutoRefresh seconds={10} />}

    <section className="card">
      <form className="form-row" method="get">
        <label>Assessment
          <select name="type" defaultValue={type}>{KAUSHAL_TYPES.map((t) => <option key={t} value={t}>{KAUSHAL_NAME[t]}</option>)}</select>
        </label>
        <label>From<input type="date" name="from" defaultValue={from} /></label>
        <label>To<input type="date" name="to" defaultValue={to} /></label>
        <label>Name, code or join code<input name="q" defaultValue={q} placeholder="Search" /></label>
        <button>Show</button>
      </form>
      <p className="muted">{finished.length} finished · {passed} passed · {views.length - finished.length} in progress.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Name</th><th>Code</th><th>Taken</th><th>Set A</th><th>Set B</th><th>Final</th><th>Result</th><th>Report</th><th /></tr></thead>
        <tbody>
          {views.map(({ row, view }) => <tr key={row.id}>
            <td>{row.candidateName}{row.qualification ? <><br /><small className="muted">{row.qualification}</small></> : null}</td>
            <td>{row.employeeCode ?? row.legacyCode ?? "—"}</td>
            <td>{formatIst(view.takenAt)}</td>
            <td>{view.setA ? `${view.setA.score}/${view.setA.total} · ${view.setA.percent}%` : "—"}</td>
            <td>{view.setB ? `${view.setB.points}/${view.setB.max} · ${view.setB.percent}%` : "—"}</td>
            <td>{view.final !== null ? `${view.final}%` : "—"}</td>
            <td><span className="badge">{VERDICT_LABEL[view.verdict]}</span>{view.evalError && <><br /><small className="error">{view.evalError}</small></>}</td>
            <td>{row.status === "SUBMITTED" ? <a href={withBase(`/api/kaushal/admin/report/${row.id}`)} target="_blank" rel="noreferrer">PDF</a> : "—"}</td>
            <td className="button-row">
              {row.status === "SUBMITTED" && row.setBAnswers && view.verdict !== "evaluating" && <form action={reevaluateKaushal}>
                <input type="hidden" name="attemptId" value={row.id} /><button className="secondary">Re-evaluate</button>
              </form>}
              {row.enrollmentId && (view.verdict === "not_qualified" || view.verdict === "fail") && <form action={allowKaushalRetest}>
                <input type="hidden" name="attemptId" value={row.id} /><button className="secondary">Allow retest</button>
              </form>}
            </td>
          </tr>)}
          {!views.length && <tr><td colSpan={9} className="muted">No results for these filters yet.</td></tr>}
        </tbody>
      </table></div>
    </section>

    <section className="card">
      <h2>Set A question banks</h2>
      <p className="muted">Each attempt is dealt {SET_A.questions} questions at random from its bank. Upload an Excel or CSV file with the columns Sr. No., Question, Option A to D, Answer Option and Time Seconds; it replaces that certification&apos;s bank. Tests already started keep the questions they were dealt.</p>
      <ul className="requirement-list">{KAUSHAL_TYPES.map((t) => <li key={t}><strong>{KAUSHAL_NAME[t]}</strong>: {bankSize.get(t) ?? 0} questions{!bankSize.get(t) && " (none loaded: learners cannot start Set A)"}</li>)}</ul>
      <ActionForm action={uploadKaushalBank} submitLabel="Upload and replace this bank">
        <label>Replace the bank for
          <select name="type" defaultValue={type}>{KAUSHAL_TYPES.map((t) => <option key={t} value={t}>{KAUSHAL_NAME[t]}</option>)}</select>
        </label>
        <label>Question file<input type="file" name="file" accept=".csv,.xlsx,.xls" required /></label>
      </ActionForm>
      <p className="muted">Courses carry a certification from the course&apos;s own admin page (<Link href="/admin/courses">Courses</Link>, then Kaushal certification).</p>
    </section>
  </main>;
}
