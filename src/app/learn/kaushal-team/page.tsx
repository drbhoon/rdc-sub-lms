import { KaushalCell } from "@/components/kaushal-chip";
import { db } from "@/lib/db";
import { withBase } from "@/lib/base-path";
import { formatIstDate } from "@/lib/ist";
import { kaushalCourses, kaushalEnrolments } from "@/lib/kaushal-automation";
import { CATEGORY_NAME, FUNCTIONS, FUNCTION_NAME, averageScore } from "@/lib/kaushal-scheme";
import { kaushalRoster, kaushalTeamScope, plantIndex } from "@/lib/kaushal-standing";
import { requireUser } from "@/lib/session";

/**
 * Kaushal for the people in charge of plants (Dr Bhoon, 2027-01-01): the Plant Manager sees their plant, the PM's
 * RM (reporting manager) and the Business Head (RM of RM) see the plants below them. Read only: anyone who should
 * not be in Kaushal, or is missing, is reported to HR, who remove or add them with a reason.
 */
export default async function KaushalTeamPage({ searchParams }: { searchParams: Promise<{ plant?: string; q?: string; target?: string; enrolled?: string }> }) {
  const user = await requireUser();
  const params = await searchParams;
  const scope = await kaushalTeamScope(user.employee?.employeeCode);
  if (!scope.size) {
    return <main className="container"><section className="card">
      <h1>Kaushal: my plants</h1>
      <p>This page is for Plant Managers, their reporting managers and Business Heads. The employee master does not show you as any of these for a plant.</p>
      <p className="muted">If that is wrong, ask HR to check your role, plant code and reporting manager in the employee master.</p>
    </section></main>;
  }

  const [{ members }, enrolments] = await Promise.all([kaushalRoster(), kaushalCourses().then((courses) => kaushalEnrolments(courses))]);
  const code = (value: string | null) => String(value ?? "").trim().toUpperCase();
  const plants = plantIndex(members).plants.filter((plant) => plant.plantCode && scope.has(code(plant.plantCode)));
  const viaCodes = [...new Set([...scope.values()].flatMap((row) => row.via))];
  const pmNames = new Map((viaCodes.length
    ? await db.employee.findMany({ where: { employeeCode: { in: viaCodes, mode: "insensitive" } }, select: { employeeCode: true, name: true } })
    : []).map((row) => [code(row.employeeCode), row.name]));
  const linkText = (plantCode: string) => {
    const row = scope.get(code(plantCode))!;
    if (row.how === "PM") return "You are the PM";
    const names = row.via.map((pm) => pmNames.get(pm) ?? pm).join(", ");
    return row.how === "RM" ? `You are the RM of ${names}` : `Business Head: ${names}'s RM reports to you`;
  };

  const plantOf = new Map(plants.flatMap((plant) => plant.memberIds.map((id) => [id, plant] as const)));
  const mine = members.filter((member) => plantOf.has(member.employeeId));
  const enrolledOn = (employeeId: string) => enrolments.get(employeeId) ?? {};
  const isEnrolled = (employeeId: string) => Object.keys(enrolledOn(employeeId)).length > 0;
  const allGreen = (ids: Set<string>) => mine.filter((member) => ids.has(member.employeeId) && FUNCTIONS.every((fn) => member.functions[fn].colour === "GREEN")).length;
  const q = (params.q ?? "").trim().toLowerCase();
  const shown = mine.filter((member) =>
    (!params.plant || plantOf.get(member.employeeId)?.key === params.plant)
    && (!q || `${member.name} ${member.code} ${member.designation} ${member.role ?? ""}`.toLowerCase().includes(q))
    && (!params.target || (params.target === "met" ? member.target.met : !member.target.met))
    && (!params.enrolled || (params.enrolled === "yes" ? isEnrolled(member.employeeId) : !isEnrolled(member.employeeId))))
    .sort((a, b) => (plantOf.get(a.employeeId)!.plant.localeCompare(plantOf.get(b.employeeId)!.plant)) || a.name.localeCompare(b.name));
  const filtered = Boolean(params.plant || q || params.target || params.enrolled);

  return <main className="container wide">
    <section className="card">
      <h1>Kaushal: my plants</h1>
      <p>Everyone in Kaushal at {plants.length === 1 ? "your plant" : `your ${plants.length} plants`}: their colour in Batching, Materials and Technical, Kaushal score and target. A plant scores 5 only when everyone is Green in all three.</p>
      <div className="score-strip">
        <div className="score-box"><span>Plants</span><strong>{plants.length}</strong></div>
        <div className="score-box"><span>People in Kaushal</span><strong>{mine.length}</strong></div>
        <div className="score-box"><span>Kaushal index</span><strong>{averageScore(mine.map((member) => member.score)) ?? "-"}</strong></div>
        <div className="score-box"><span>Green in all three</span><strong>{allGreen(new Set(mine.map((member) => member.employeeId)))}</strong></div>
      </div>
      <p className="muted">Green is 76.7% (23 of 30) and above (5 marks), Yellow 63% to 76.7% (3), Red below or not taken (1). A person&apos;s score is the average of the three; a plant&apos;s index is the average of its people.</p>
    </section>

    {plants.length > 1 && <section className="card">
      <h2>Plants</h2>
      <div className="table-wrap"><table className="table-compact">
        <thead><tr><th>Plant</th><th>How you see it</th><th>People</th><th>Index</th><th>Green in all three</th><th>Enrolled</th></tr></thead>
        <tbody>{plants.map((plant) => {
          const ids = new Set(plant.memberIds);
          return <tr key={plant.key}>
            <td><a href={withBase(`/learn/kaushal-team?plant=${encodeURIComponent(plant.key)}`)}>{plant.plant}</a><br /><span className="muted">{plant.plantCode}</span></td>
            <td>{linkText(plant.plantCode!)}</td>
            <td>{plant.people}</td>
            <td><strong>{plant.index}</strong></td>
            <td>{allGreen(ids)}</td>
            <td>{plant.memberIds.filter(isEnrolled).length}</td>
          </tr>;
        })}</tbody>
      </table></div>
    </section>}

    <section className="card">
      <h2>People</h2>
      {plants.length === 1 && <p className="muted">{plants[0].plant} ({plants[0].plantCode}) · {linkText(plants[0].plantCode!)}</p>}
      <form className="form-row k-filters" method="get">
        {plants.length > 1 && <select name="plant" defaultValue={params.plant ?? ""} aria-label="Plant">
          <option value="">All my plants</option>
          {plants.map((plant) => <option key={plant.key} value={plant.key}>{plant.plant}</option>)}
        </select>}
        <input type="search" name="q" defaultValue={params.q ?? ""} placeholder="Name, code, role" aria-label="Search people" />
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
          {filtered && <a className="button secondary" href={withBase("/learn/kaushal-team")}>Clear</a>}
        </div>
      </form>
      <p className="muted">{shown.length} of {mine.length} shown. B, M, T = Batching, Materials, Technical. &quot;Enrolled&quot; under a colour means they are on that Kaushal course.</p>
      <div className="table-wrap"><table className="table-compact">
        <thead><tr><th>Person</th>{plants.length > 1 && <th>Plant</th>}<th>Category</th><th>B</th><th>M</th><th>T</th><th>Score</th><th>Target</th><th>Next course</th></tr></thead>
        <tbody>
          {shown.map((member) => <tr key={member.employeeId}>
            <td><strong>{member.name}</strong><br /><span className="muted">{member.code} · {member.role || member.designation}</span></td>
            {plants.length > 1 && <td>{plantOf.get(member.employeeId)!.plant}</td>}
            <td>{CATEGORY_NAME[member.category]}</td>
            {FUNCTIONS.map((fn) => <td key={fn}><KaushalCell fn={fn} state={member.functions[fn]} enrolment={enrolledOn(member.employeeId)[fn]} /></td>)}
            <td><strong>{member.score}</strong></td>
            <td className={member.target.met ? "result-pass" : undefined}>{member.target.met ? "Met" : member.target.text}{!member.target.met && member.target.due && <><br /><span className="muted">by {formatIstDate(member.target.due)}</span></>}</td>
            <td>{member.first ? FUNCTION_NAME[member.first] : <span className="muted">All Green</span>}</td>
          </tr>)}
          {!shown.length && <tr><td colSpan={plants.length > 1 ? 9 : 8}>Nobody matches.</td></tr>}
        </tbody>
      </table></div>
      <p><strong>Someone listed who should not be in Kaushal, or someone missing?</strong> Tell HR with the person&apos;s code and the reason. HR removes or adds them; the list is worked out from the employee master.</p>
    </section>
  </main>;
}
