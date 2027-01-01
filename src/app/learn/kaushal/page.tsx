import Link from "next/link";
import { enrolMeInKaushal } from "@/actions/kaushal-scheme";
import { ActionForm } from "@/components/action-form";
import { formatIstDate } from "@/lib/ist";
import { kaushalPlans } from "@/lib/kaushal-automation";
import { CATEGORY_NAME, FUNCTIONS, FUNCTION_NAME, MARKS, type Colour, type KaushalFunction } from "@/lib/kaushal-scheme";
import { requireUser } from "@/lib/session";

const WORD: Record<Colour, string> = { GREEN: "Green", YELLOW: "Yellow", RED: "Red" };

/** A member's own Kaushal: colours, score, target, and the courses to finish or add. */
export default async function MyKaushalPage({ searchParams }: { searchParams: Promise<{ added?: string; asked?: string }> }) {
  const user = await requireUser();
  const { added, asked } = await searchParams;
  // Back from an "Add Kaushal …" link in an e-mail: say what was added, or why nothing was.
  const addedNames = (added ?? "").split("-").filter((fn): fn is KaushalFunction => (FUNCTIONS as readonly string[]).includes(fn)).map((fn) => `Kaushal ${FUNCTION_NAME[fn]}`);
  const addedNote = added === undefined ? null
    : addedNames.length ? `Added: ${addedNames.join(", ")}. ${addedNames.length === 1 ? "It is" : "They are"} in My courses.`
    : `Nothing was added${asked && (FUNCTIONS as readonly string[]).includes(asked) ? `: Kaushal ${FUNCTION_NAME[asked as KaushalFunction]} is already in your courses, already Green, or not open yet` : ": the courses are already in your courses or already Green"}.`;
  const { plans, courses } = user.employeeId ? await kaushalPlans(new Date(), user.employeeId) : { plans: [], courses: {} };
  const mine = plans[0];
  if (!mine) {
    return <main className="container"><section className="card">
      <h1>My Kaushal</h1>
      <p>You are not in the Kaushal scheme. Kaushal is for RDC plant staff, trainees and Batching Plant Operators.</p>
    </section></main>;
  }
  const { member, plan, enrolments } = mine;
  return <main className="container">
    {addedNote && <p className={addedNames.length ? "notice success" : "notice"} role="status">{addedNote}</p>}
    <section className="card">
      <span className="badge">{CATEGORY_NAME[member.category]}</span>
      <h1>My Kaushal</h1>
      <div className="score-strip">
        <div className="score-box"><span>Kaushal score</span><strong>{member.score}</strong></div>
        {FUNCTIONS.map((fn) => <div className="score-box" key={fn}><span>{FUNCTION_NAME[fn]}</span><strong><span className={`k-chip k-${member.functions[fn].colour.toLowerCase()}`}>{member.functions[fn].colour[0]}</span> {WORD[member.functions[fn].colour]}</strong></div>)}
      </div>
      {!member.placement.salesTrainee && <p><strong>Kaushal:</strong> be Green in all three. Take them in this order: {member.order.map((fn) => FUNCTION_NAME[fn]).join(", ")}.</p>}
      <p>{member.target.met ? <><strong>Target met:</strong> {member.target.text}. Well done.</> : <><strong>Your target:</strong> {member.target.text}{member.target.due ? `, by ${formatIstDate(member.target.due)}` : ""}.</>}</p>
      <p className="muted">Green is 76.7% (23 of 30) and above (5 marks), Yellow 63% to 76.7% (3), Red below or not taken (1). Your score is the average of the three.</p>
    </section>

    <section className="card">
      <h2>Your Kaushal courses</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Function</th><th>Colour</th><th>What next</th></tr></thead>
        <tbody>{[...member.order, ...FUNCTIONS.filter((fn) => !member.order.includes(fn))].map((fn) => {
          const state = member.functions[fn];
          const enrolment = enrolments[fn];
          const course = courses[fn];
          let next: React.ReactNode;
          if (!member.placement.required.includes(fn)) next = <span className="muted">Not required for you</span>;
          else if (state.colour === "GREEN") next = "Done";
          else if (enrolment) next = plan.retakeOn[fn]
            ? <>Next attempt opens on {formatIstDate(plan.retakeOn[fn]!)}</>
            : <Link className="button secondary small" href={`/learn/courses/${enrolment.courseId}`}>Open the course</Link>;
          else if (course && plan.offer.includes(fn)) next = <ActionForm action={enrolMeInKaushal} submitLabel={`Add Kaushal ${FUNCTION_NAME[fn]}`} buttonClassName="small" className="reminder-row"><input type="hidden" name="fn" value={fn} /></ActionForm>;
          else next = <span className="muted">Not open yet</span>;
          return <tr key={fn}>
            <td><strong>Kaushal {FUNCTION_NAME[fn]}</strong></td>
            <td><span className={`k-chip k-${state.colour.toLowerCase()}`}>{state.colour[0]}</span> {WORD[state.colour]} ({MARKS[state.colour]}){state.percent !== null ? <span className="muted"> · {state.percent}%</span> : null}</td>
            <td>{next}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {plan.backstop && <p className="message">Choose at least one course{plan.backstop.fn ? <> by {formatIstDate(plan.backstop.on)}, or you will be put on Kaushal {FUNCTION_NAME[plan.backstop.fn]}</> : null}.</p>}
      {plan.offer.length > 1 && <ActionForm action={enrolMeInKaushal} submitLabel="Add all of them" className="reminder-row"><input type="hidden" name="fn" value="all" /></ActionForm>}
      <p className="muted">Finish each course, then take its Kaushal test on your own. Tests are proctored. You get your score and a reminder every Monday until you are Green in all.</p>
    </section>
  </main>;
}
