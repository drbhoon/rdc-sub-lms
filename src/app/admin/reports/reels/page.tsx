import { Film } from "lucide-react";
import { UserRole } from "@prisma/client";
import { AdminHero } from "@/components/admin-ui";
import { ReportTabs } from "@/components/report-tabs";
import { withBase } from "@/lib/base-path";
import { formatIst } from "@/lib/ist";
import { getReportPeriod } from "@/lib/report-period";
import { requireRole } from "@/lib/session";
import { loadStaffReelReport } from "@/lib/staff-reel-report";

/** The reels report: what was sent in a period, how it went and the Stars it earned, with an Excel download. */
export default async function ReelsReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireRole(UserRole.ADMIN);
  const params = await searchParams;
  const period = getReportPeriod(params);
  const { rows, people } = await loadStaffReelReport(period);
  const query = new URLSearchParams({ period: period.key, from: period.fromInput, to: period.toInput }).toString();
  const count = (status: string) => rows.filter((row) => row.status === status).length;

  return <main className="container">
    <AdminHero icon={Film} title="Reels report" subtitle={`Staff reels sent: ${period.label}.`}>
      <a className="button hero-button" href={withBase(`/api/reports/staff-reels?${query}`)}>Download Excel</a>
    </AdminHero>
    <ReportTabs active="/admin/reports/reels" />
    <form className="period-filter card" method="get">
      <label>Period
        <select name="period" defaultValue={period.key}>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="week">Week</option>
          <option value="month">Month</option>
          <option value="year">Year</option>
          <option value="custom">Custom period</option>
        </select>
      </label>
      <label>From<input type="date" name="from" defaultValue={period.fromInput} /></label>
      <label>To<input type="date" name="to" defaultValue={period.toInput} /></label>
      <button>Apply</button>
    </form>

    <section className="card">
      <p><strong>{rows.length}</strong> sent · <strong>{count("Live")}</strong> live · <strong>{count("Waiting")}</strong> waiting · <strong>{count("Not approved")}</strong> not approved · <strong>{count("Removed")}</strong> removed · <strong>{rows.reduce((sum, row) => sum + row.likes, 0)}</strong> likes · <strong>{rows.reduce((sum, row) => sum + row.starsSent + row.starsWaiting, 0)}</strong> Prerna Stars earned</p>
    </section>

    <section className="card">
      <h2>By employee</h2>
      {people.length ? <div className="table-wrap"><table className="table-compact stack-table">
        <thead><tr><th>Employee</th><th>Company</th><th>Sent</th><th>Approved</th><th>Not approved</th><th>Removed</th><th>Likes</th><th>Stars</th></tr></thead>
        <tbody>{people.slice(0, 100).map((person) => <tr key={person.employeeCode}>
          <td data-label="Employee">{person.employeeName}<span className="sub">{person.employeeCode}</span></td><td data-label="Company">{person.company}</td>
          <td data-label="Sent">{person.sent}</td><td data-label="Approved">{person.approved}</td><td data-label="Not approved">{person.notApproved}</td><td data-label="Removed">{person.removed}</td><td data-label="Likes">{person.likes}</td><td data-label="Stars">{person.stars}</td>
        </tr>)}</tbody>
      </table></div> : <p className="muted">No reels were sent in this period.</p>}
    </section>

    <section className="card">
      <h2>Reels</h2>
      {rows.length ? <div className="table-wrap"><table className="table-compact stack-table">
        <thead><tr><th>Sent</th><th>Employee</th><th>Reel</th><th>Status</th><th>Rating</th><th>Likes</th><th>Stars</th></tr></thead>
        <tbody>{rows.slice(0, 200).map((row, index) => <tr key={index}>
          <td data-label="Sent">{formatIst(row.sentAt)}</td><td data-label="Employee">{row.employeeName}<span className="sub">{row.company}</span></td><td data-label="Reel">{row.title}</td>
          <td data-label="Status">{row.status}</td><td data-label="Rating">{row.rating ?? ""}</td><td data-label="Likes">{row.likes}</td><td data-label="Stars">{row.starsSent + row.starsWaiting}</td>
        </tr>)}</tbody>
      </table></div> : <p className="muted">No reels were sent in this period.</p>}
      {rows.length > 200 && <p className="muted">Showing the latest 200. The Excel file has all {rows.length}.</p>}
    </section>
  </main>;
}
