import { Users } from "lucide-react";
import { UserRole } from "@prisma/client";
import { clearKaushalOverride, runKaushalNow, saveKaushalCompanies, setKaushalAutomation, setKaushalMembership, uploadKaushalStatus } from "@/actions/kaushal-scheme";
import { db } from "@/lib/db";
import { kaushalCourses, kaushalEnrolments, kaushalPreview, type RunSummary } from "@/lib/kaushal-automation";
import { KaushalCell } from "@/components/kaushal-chip";
import { ActionForm } from "@/components/action-form";
import { AdminHero } from "@/components/admin-ui";
import { CollapsibleCard } from "@/components/collapsible-card";
import { withBase } from "@/lib/base-path";
import { formatIst, formatIstDate } from "@/lib/ist";
import { CATEGORY_NAME, FUNCTIONS, FUNCTION_NAME, type Category } from "@/lib/kaushal-scheme";
import { kaushalRoster, loadKaushalCompanies, plantIndex } from "@/lib/kaushal-standing";
import { hasRole, requireRole } from "@/lib/session";

const SHOWN = 300;
const CATEGORIES: Category[] = ["STAFF", "STAFF_TP", "CUB", "COLT", "COLT_TP", "ADDED"];

/**
 * Everyone in Kaushal, worked out from the employee master; their colours, score and target; and the people the
 * rules leave out that a Super Admin may want to check. Adding or removing someone (with a reason) is the only
 * thing typed in by hand.
 */
export default async function KaushalMembersPage({ searchParams }: { searchParams: Promise<{ q?: string; category?: string; plant?: string; target?: string; enrolled?: string }> }) {
  const user = await requireRole(UserRole.ADMIN);
  const superAdmin = hasRole(user, "SUPER_ADMIN");
  const params = await searchParams;
  const [{ members, outsiders }, companies, settings, preview, enrolments] = await Promise.all([
    kaushalRoster(), loadKaushalCompanies(), db.kaushalSettings.findUnique({ where: { id: "default" } }), kaushalPreview(),
    kaushalCourses().then((courses) => kaushalEnrolments(courses)),
  ]);
  // Enrolled on each Kaushal course, members only; and anyone on a Kaushal course who is not a member.
  const memberIds = new Set(members.map((member) => member.employeeId));
  const enrolledOn = (employeeId: string) => enrolments.get(employeeId) ?? {};
  const isEnrolled = (employeeId: string) => Object.keys(enrolledOn(employeeId)).length > 0;
  const enrolledCount = Object.fromEntries(FUNCTIONS.map((fn) => [fn, members.filter((member) => enrolledOn(member.employeeId)[fn]).length]));
  const enrolledOutside = [...enrolments.keys()].filter((id) => !memberIds.has(id));
  const outsideNames = enrolledOutside.length
    ? await db.employee.findMany({ where: { id: { in: enrolledOutside.slice(0, 20) } }, select: { name: true, employeeCode: true } })
    : [];
  const automationOn = Boolean(settings?.automationOn);
  const lastRun = settings?.lastRunSummary as RunSummary | null | undefined;
  const { overall } = plantIndex(members);
  const q = (params.q ?? "").trim().toLowerCase();
  const plants = [...new Set(members.map((member) => member.location ?? "Unknown"))].sort();
  const shown = members.filter((member) =>
    (!q || `${member.name} ${member.code} ${member.designation} ${member.role ?? ""}`.toLowerCase().includes(q))
    && (!params.category || member.category === params.category)
    && (!params.plant || (member.location ?? "Unknown") === params.plant)
    && (!params.target || (params.target === "met" ? member.target.met : !member.target.met))
    && (!params.enrolled || (params.enrolled === "yes" ? isEnrolled(member.employeeId) : !isEnrolled(member.employeeId))));
  const count = (category: Category) => members.filter((member) => member.category === category).length;
  const filtered = Boolean(q || params.category || params.plant || params.target || params.enrolled);

  return <main className="container wide">
    <AdminHero icon={Users} title="Kaushal members" subtitle="Who is in Kaushal, their colour in each function, Kaushal score and target. Worked out from the employee master." />

    <section className="score-strip">
      <div className="score-box"><span>In Kaushal</span><strong>{members.length}</strong></div>
      <div className="score-box"><span>Kaushal index</span><strong>{overall ?? "-"}</strong></div>
      <div className="score-box"><span>Cubs / Colts</span><strong>{count("CUB")} / {count("COLT") + count("COLT_TP")}</strong></div>
      <div className="score-box"><span>Target met</span><strong>{members.filter((member) => member.target.met).length}</strong></div>
      <div className="score-box"><span>Enrolled B / M / T</span><strong>{FUNCTIONS.map((fn) => enrolledCount[fn]).join(" / ")}</strong></div>
    </section>
    {enrolledOutside.length > 0 && <p className="muted">{enrolledOutside.length} {enrolledOutside.length === 1 ? "person is" : "people are"} enrolled on a Kaushal course but not a Kaushal member, so not counted above: {outsideNames.map((row) => `${row.name} (${row.employeeCode})`).join(", ")}{enrolledOutside.length > outsideNames.length ? " and others" : ""}. Check them under &quot;Left out&quot; below.</p>}

    <section className={`card k-automation ${automationOn ? "k-on" : "k-off"}`}>
      <h2>Automation: {automationOn ? "ON" : "OFF"}</h2>
      <p>{automationOn
        ? "Every day at 08:00: each new member is e-mailed to choose one, two or all of the Kaushal courses; with nothing chosen a week later, the LMS puts them on the next course in their order (Technical staff Batching, Technical, Materials; everyone else Batching, Materials, Technical; Sales trainees Technical). A new attempt opens 30 days after a test that was not Green. Every Monday each member not yet Green in everything gets their own score and what is left. No daily reminders."
        : "Nothing is enrolled or e-mailed while the automation is off."}</p>
      <p><strong>{automationOn ? "Today's run" : "If switched on today"}:</strong> {preview.invite} to be e-mailed to choose their course; {preview.choosing} choosing now; {preview.enrol} to be enrolled by the LMS after a week with nothing chosen{preview.enrol ? ` (${FUNCTIONS.map((fn) => `${FUNCTION_NAME[fn]} ${preview.byFunction[fn]}`).join(", ")})` : ""}; {preview.retakes} retake{preview.retakes === 1 ? "" : "s"} to open; {preview.reminded} get the Monday reminder; {preview.allGreen} Green in everything required.</p>
      {(preview.invite + preview.choosing) > 0 && <p className="muted">If the new members choose nothing, the LMS will put them on: {FUNCTIONS.map((fn) => `${FUNCTION_NAME[fn]} ${preview.choosingBy[fn] + preview.inviteBy[fn]}`).join(", ")}.</p>}
      {preview.missingCourses.length > 0 && <p className="message error-box">No published, active Kaushal course for {preview.missingCourses.map((fn) => FUNCTION_NAME[fn]).join(", ")}: nobody can be put on {preview.missingCourses.length === 1 ? "it" : "them"}. Set the course&apos;s Kaushal type and publish it.</p>}
      {lastRun && <p className="muted">Last run {formatIst(new Date(lastRun.ranAt))}: {lastRun.invited ? `${lastRun.invited} invited to choose, ` : ""}{lastRun.enrolled} enrolled by the LMS, {lastRun.retakes} retakes opened, {lastRun.weekly} Monday e-mails{lastRun.mailsFailed ? `, ${lastRun.mailsFailed} e-mails failed` : ""}{lastRun.stoppedAtCap ? " (stopped at the day's mail limit; the rest follow next day)" : ""}.</p>}
      {superAdmin && <div className="k-filter-buttons">
        <form action={setKaushalAutomation}>
          <input type="hidden" name="on" value={automationOn ? "no" : "yes"} />
          <button className={automationOn ? "secondary" : undefined}>{automationOn ? "Switch off" : "Switch on"}</button>
        </form>
        {automationOn && <ActionForm action={runKaushalNow} submitLabel="Run now" buttonClassName="secondary">{null}</ActionForm>}
      </div>}
    </section>

    <section className="card">
      <form className="form-row k-filters" method="get">
        <input type="search" name="q" defaultValue={params.q ?? ""} placeholder="Name, code, role" aria-label="Search members" />
        <select name="category" defaultValue={params.category ?? ""} aria-label="Category">
          <option value="">All categories</option>
          {CATEGORIES.map((category) => <option key={category} value={category}>{CATEGORY_NAME[category]} ({count(category)})</option>)}
        </select>
        <select name="plant" defaultValue={params.plant ?? ""} aria-label="Plant">
          <option value="">All plants</option>
          {plants.map((plant) => <option key={plant} value={plant}>{plant}</option>)}
        </select>
        <select name="target" defaultValue={params.target ?? ""} aria-label="Target">
          <option value="">Target met or not</option>
          <option value="met">Target met</option>
          <option value="open">Target not met</option>
        </select>
        <select name="enrolled" defaultValue={params.enrolled ?? ""} aria-label="Enrolled">
          <option value="">Enrolled or not</option>
          <option value="yes">Enrolled on a Kaushal course</option>
          <option value="no">Not enrolled</option>
        </select>
        <div className="k-filter-buttons">
          <button type="submit">Show</button>
          {filtered && <a className="button secondary" href={withBase("/admin/kaushal-members")}>Clear</a>}
          <a className="button secondary" href={withBase("/api/kaushal-scheme/members.xlsx")}>Download Excel</a>
        </div>
      </form>
      <p className="muted">{shown.length} of {members.length} shown{shown.length > SHOWN ? `, the first ${SHOWN} below; narrow the search or download the Excel for all` : ""}. B, M, T = Batching, Materials, Technical. A colour with no test or file yet counts as Red. &quot;Enrolled&quot; under a colour means they are on that Kaushal course.</p>
      <div className="table-wrap"><table className="table-compact">
        <thead><tr><th>Person</th><th>Category</th><th>Plant</th><th>B</th><th>M</th><th>T</th><th>Score</th><th>Target</th><th>Next course</th>{superAdmin && <th>Kaushal</th>}</tr></thead>
        <tbody>
          {shown.slice(0, SHOWN).map((member) => <tr key={member.employeeId}>
            <td><strong>{member.name}</strong><br /><span className="muted">{member.code} · {member.role || member.designation}{member.dateOfJoining ? ` · joined ${formatIstDate(member.dateOfJoining)}` : ""}</span></td>
            <td>{CATEGORY_NAME[member.category]}{member.placement.salesTrainee && <><br /><span className="muted">Sales: Technical only, not in the index</span></>}{member.category !== "STAFF" && member.category !== "STAFF_TP" && <><br /><span className="muted">{member.placement.why}</span></>}</td>
            <td>{member.location ?? "-"}{member.plantCode && <><br /><span className="muted">{member.plantCode}</span></>}</td>
            {FUNCTIONS.map((fn) => <td key={fn}><KaushalCell fn={fn} state={member.functions[fn]} enrolment={enrolledOn(member.employeeId)[fn]} /></td>)}
            <td><strong>{member.score}</strong></td>
            <td className={member.target.met ? "result-pass" : undefined}>{member.target.met ? "Met" : member.target.text}{!member.target.met && member.target.due && <><br /><span className="muted">by {formatIstDate(member.target.due)}</span></>}</td>
            <td>{member.first ? FUNCTION_NAME[member.first] : <span className="muted">All Green</span>}<br /><span className="muted">{member.order.map((fn) => FUNCTION_NAME[fn][0]).join(" → ")}</span></td>
            {superAdmin && <td>
              {member.override?.included
                ? <form action={clearKaushalOverride}><input type="hidden" name="employeeId" value={member.employeeId} /><span className="muted">Added: {member.override.reason}</span><br /><button className="small secondary">Undo</button></form>
                : <details className="request-ask"><summary className="button small secondary">Remove</summary>
                  <ActionForm action={setKaushalMembership} submitLabel="Take out of Kaushal" buttonClassName="small">
                    <input type="hidden" name="employeeId" value={member.employeeId} /><input type="hidden" name="included" value="out" />
                    <label>Reason<input name="reason" required minLength={5} maxLength={300} /></label>
                  </ActionForm>
                </details>}
            </td>}
          </tr>)}
          {!shown.length && <tr><td colSpan={superAdmin ? 10 : 9}>Nobody matches.</td></tr>}
        </tbody>
      </table></div>
    </section>

    <CollapsibleCard title="Left out: check these" summary={`${outsiders.filter((row) => row.removed).length} removed, ${outsiders.filter((row) => row.joinsOn).length} waiting 30 days, ${outsiders.filter((row) => !row.removed && !row.joinsOn).length} close to the rules`}>
      <p className="muted">People the rules keep out but who are close (for example an operational role with no plant code), everyone a Super Admin took out, and new joiners who come in 30 days after joining.</p>
      <div className="table-wrap"><table className="table-compact">
        <thead><tr><th>Person</th><th>Company</th><th>Plant</th><th>Why not in</th>{superAdmin && <th>Kaushal</th>}</tr></thead>
        <tbody>
          {outsiders.map((row) => <tr key={row.employeeId}>
            <td><strong>{row.name}</strong><br /><span className="muted">{row.code} · {row.role || row.designation} · {row.rollType === "offroll" ? "third party" : "on roll"}</span></td>
            <td>{row.company}</td>
            <td>{row.location ?? "-"}{row.plantCode && <><br /><span className="muted">{row.plantCode}</span></>}</td>
            <td>{row.why}{row.joinsOn && <><br /><span className="muted">Joins Kaushal on {formatIstDate(row.joinsOn)}</span></>}</td>
            {superAdmin && <td>
              {row.removed
                ? <form action={clearKaushalOverride}><input type="hidden" name="employeeId" value={row.employeeId} /><button className="small secondary">Undo</button></form>
                : row.barred ? <span className="muted">Cannot be added</span>
                : <details className="request-ask"><summary className="button small secondary">Add</summary>
                  <ActionForm action={setKaushalMembership} submitLabel="Add to Kaushal" buttonClassName="small">
                    <input type="hidden" name="employeeId" value={row.employeeId} /><input type="hidden" name="included" value="in" />
                    <label>Reason<input name="reason" required minLength={5} maxLength={300} /></label>
                  </ActionForm>
                </details>}
            </td>}
          </tr>)}
          {!outsiders.length && <tr><td colSpan={superAdmin ? 5 : 4}>Nobody.</td></tr>}
        </tbody>
      </table></div>
      {superAdmin && <p className="muted">To add anyone else, search for them in the members list above first; if they are not there, they are outside the rules: tell the developer their code.</p>}
    </CollapsibleCard>

    {superAdmin && <CollapsibleCard title="Starting status file" summary="Employee Code + Batching, Materials, Technical">
      <p>Upload the current colours: <strong>Employee Code</strong>, then <strong>Batching</strong>, <strong>Materials</strong> and <strong>Technical</strong> as GREEN, YELLOW or RED. Leave a cell blank when the person has not taken it (it counts as Red). A Kaushal test taken after the upload replaces the file&apos;s colour.</p>
      <p className="muted">HR&apos;s Kaushal Index workbook (e.g. &quot;Kaushal 2026-Sept 26.xlsx&quot;) can be uploaded as it is. The <strong>Viva Score</strong> of each function gives the colour: 23 of 30 or more Green, 19 to 22 Yellow, below 19 or &quot;Failed&quot; Red; blank, Pending, Not Joined, Reappear and NA count as not taken. Only visible sheets are read: unhide a sheet to load it.</p>
      <p><a className="button secondary" href={withBase("/api/kaushal-scheme/template.xlsx")}>Download the template (every member)</a></p>
      <ActionForm action={uploadKaushalStatus} submitLabel="Upload status file">
        <input type="file" name="file" accept=".xlsx,.csv" required aria-label="Status file" />
      </ActionForm>
    </CollapsibleCard>}

    {superAdmin && <CollapsibleCard title="Companies in Kaushal" summary={companies.chosen.join(", ") || "none"}>
      <p className="muted">Kaushal is for RDC plants only. On-roll plant staff of the ticked companies are in; third-party Batching Plant Operators and trainees are in wherever they work.</p>
      <ActionForm action={saveKaushalCompanies} submitLabel="Save companies">
        {companies.all.map((name) => <label className="checkbox" key={name}><input type="checkbox" name="company" value={name} defaultChecked={companies.chosen.includes(name)} />{name}</label>)}
      </ActionForm>
    </CollapsibleCard>}
  </main>;
}
