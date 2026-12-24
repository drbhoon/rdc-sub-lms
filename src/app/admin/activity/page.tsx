import { History } from "lucide-react";
import { UserRole } from "@prisma/client";
import { AdminHero } from "@/components/admin-ui";
import { ACTIVITY_DAYS, activityCutoff, actionLabel, actorText, activityDetails, detailsSearchText, NOT_STAFF_ACTIONS, targetText } from "@/lib/activity-log";
import { loadActivityNames } from "@/lib/activity-names";
import { pruneActivityLog } from "@/lib/activity-prune";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { requireRole } from "@/lib/session";

/** The last seven days hold a few hundred entries at most; this keeps a bad week from making the page heavy. */
const LOAD_LIMIT = 3000;
const SHOW_LIMIT = 500;
const SYSTEM = "__system";

/** Who did what, for the last seven days. Super Admin only: it is how the other administrators' changes are checked. */
export default async function ActivityHistoryPage({ searchParams }: { searchParams: Promise<{ who?: string; q?: string }> }) {
  await requireRole(UserRole.SUPER_ADMIN);
  const { who, q } = await searchParams;
  const search = (q ?? "").trim().slice(0, 100).toLowerCase();
  // Anything older than a week is gone for good; clearing it here too means a server without the worker's clock stays tidy.
  await pruneActivityLog();

  const rows = await db.auditLog.findMany({
    where: { createdAt: { gte: activityCutoff() }, action: { notIn: NOT_STAFF_ACTIONS } },
    include: { actor: { select: { email: true, employee: { select: { name: true } } } } },
    orderBy: { createdAt: "desc" },
    take: LOAD_LIMIT,
  });

  const names = await loadActivityNames(rows);
  const entries = rows.map((row) => {
    const enrolled = names.enrolled.get(row.id);
    const details = activityDetails(enrolled ? { ...(row.metadata as object), learners: enrolled } : row.metadata, names.lookup);
    const actor = actorText({ actorUserId: row.actorUserId, actorName: row.actorName ?? row.actor?.employee?.name ?? null, actorEmail: row.actorEmail ?? row.actor?.email ?? null });
    const key = row.actorUserId || row.actorEmail ? (row.actorEmail ?? row.actor?.email ?? row.actorUserId ?? SYSTEM) : SYSTEM;
    return {
      id: row.id,
      at: formatIst(row.createdAt),
      key,
      actor,
      what: actionLabel(row.action),
      target: targetText(row),
      details,
      searchable: detailsSearchText(details),
    };
  });

  // Everyone who did something this week, for the filter.
  const people = new Map<string, string>();
  for (const entry of entries) if (!people.has(entry.key)) people.set(entry.key, entry.actor.name);

  const shown = entries.filter((entry) => {
    if (who && entry.key !== who) return false;
    if (!search) return true;
    return [entry.actor.name, entry.actor.email ?? "", entry.what, entry.target ?? "", entry.searchable].some((text) => text.toLowerCase().includes(search));
  });
  const filtered = Boolean(who || search);

  return <main className="container wide">
    <AdminHero icon={History} title="Activity history" subtitle={`Who did what in the last ${ACTIVITY_DAYS} days. Older entries are deleted automatically.`} />
    <section className="card">
      <form className="employee-search" method="get" role="search">
        <select name="who" defaultValue={who ?? ""} aria-label="Person">
          <option value="">Everyone</option>
          {[...people.entries()].map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <input type="search" name="q" defaultValue={q ?? ""} placeholder="Search, e.g. deleted, a course or an employee name" aria-label="Search the history" maxLength={100} />
        <button type="submit">Search</button>
        {filtered && <a className="button secondary" href={withBase("/admin/activity")}>Clear</a>}
      </form>
      <div className="table-wrap"><table>
        <thead><tr><th>When (India time)</th><th>Who</th><th>What they did</th><th>On</th><th>Details</th></tr></thead>
        <tbody>
          {shown.slice(0, SHOW_LIMIT).map((entry) => <tr key={entry.id}>
            <td>{entry.at}</td>
            <td><strong>{entry.actor.name}</strong>{entry.actor.email && <><br /><span className="muted">{entry.actor.email}</span></>}</td>
            <td>{entry.what}</td>
            <td>{entry.target ?? <span className="muted">-</span>}</td>
            <td className="activity-details">
              {entry.details.map((detail) => <div key={detail.label}>
                <span className="muted">{detail.label}:</span> {detail.text}
                {detail.items && <details className="activity-list">
                  <summary>{detail.items.length > 1 ? `Show all ${detail.items.length}` : "Show more"}</summary>
                  <ol>{detail.items.map((item, index) => <li key={index}>{item}</li>)}</ol>
                </details>}
              </div>)}
              {!entry.details.length && <span className="muted">-</span>}
            </td>
          </tr>)}
          {!shown.length && <tr><td colSpan={5}>{filtered ? "Nothing matches." : "Nothing has been recorded in the last 7 days."}</td></tr>}
        </tbody>
      </table></div>
      <p className="muted">
        {shown.length} entr{shown.length === 1 ? "y" : "ies"}{shown.length > SHOW_LIMIT ? `, the newest ${SHOW_LIMIT} shown. Search to narrow it` : ""}
        {rows.length >= LOAD_LIMIT ? `. Only the newest ${LOAD_LIMIT} entries of the week are loaded` : ""}.
        Sign-ins and learners&apos; own uploads are not listed here.
      </p>
    </section>
  </main>;
}
