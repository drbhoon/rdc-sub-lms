import { decideTestPhoto } from "@/actions/proctor";
import { withBase } from "@/lib/base-path";
import { formatIst } from "@/lib/ist";
import { listRefs, proctorConfigured, type ProctorRef } from "@/lib/proctor";
import { hasRole, requireUser } from "@/lib/session";

/** Newest first; but a face that also belongs to somebody else is what an audit should look at first. */
const suspectFirst = (refs: ProctorRef[]) => [...refs.filter((ref) => ref.duplicates.length), ...refs.filter((ref) => !ref.duplicates.length)];

/**
 * The faces proctored tests compare with. Photos employees give LMS are used without approval (Dr Bhoon,
 * 2026-12-25) and audited here by an LMS admin; only a test photo that does not look like the person's LMS photo
 * waits for someone, and a manager sees those of their own people.
 */
export default async function TestPhotosPage() {
  const user = await requireUser();
  const admin = hasRole(user, "ADMIN");
  if (!proctorConfigured()) return <main className="container"><section className="card"><h1>Test photos</h1><p>Proctoring is not set up on this server yet.</p></section></main>;
  let waiting: ProctorRef[] = [];
  let inUse: ProctorRef[] = [];
  let failed = false;
  try {
    [waiting, inUse] = await Promise.all([
      listRefs(admin ? { status: "pending", limit: 300 } : { approverEmail: user.email, status: "pending", limit: 300 }),
      admin ? listRefs({ status: "approved", limit: 300 }).then(suspectFirst) : [],
    ]);
  } catch {
    failed = true;
  }
  const mine = user.employee?.employeeCode;

  const photo = (ref: ProctorRef, pending: boolean) => <div className="proctor-row" key={ref.id}>
    <img className="proctor-photo" src={withBase(`/api/proctor/image?ref=${ref.id}`)} alt={`Photo of ${ref.name ?? ref.person_id}`} loading="lazy" />
    <div>
      <strong>{ref.name ?? "-"}</strong> <span className="muted">{ref.person_id}</span>
      <p className="muted">{ref.source === "profile" ? "LMS photo" : "Test photo"}, {ref.source === "profile" ? "in use since" : "taken"} {formatIst(new Date(ref.created_at))}.</p>
      {ref.issues.includes("differs_from_profile") && <p className="error">This face does not look like the person&apos;s LMS photo.</p>}
      {ref.duplicates.length > 0 && <p className="error">This face also looks like {ref.duplicates.map((d) => `${d.name ?? "?"} (${d.person_id})`).join(", ")}. It may be someone else&apos;s face.</p>}
      {ref.person_id === mine ? <p className="muted">This is your own photo: someone else checks it.</p> : <>
        {pending && <form action={decideTestPhoto}>
          <input type="hidden" name="refId" value={ref.id} />
          <input type="hidden" name="decision" value="approve" />
          <button type="submit">Approve</button>
        </form>}
        <form action={decideTestPhoto}>
          <input type="hidden" name="refId" value={ref.id} />
          <input type="hidden" name="decision" value="reject" />
          <input name="reason" required maxLength={300} placeholder={ref.source === "live" ? "Why not? (shown to them)" : "Why not?"} aria-label="Reason for rejecting" />
          <button type="submit" className="secondary">Reject</button>
        </form>
      </>}
    </div>
  </div>;

  return <main className="container">
    <span className="badge">Proctored tests</span>
    <h1>Test photos</h1>
    {failed && <p className="notice">The proctoring service did not answer. Please try again in a minute.</p>}
    <section className="card">
      <h2>Waiting for a check</h2>
      <p className="muted">Test photos that do not look like the person&apos;s LMS photo. Approve one only if you are sure it is the person named.</p>
      {!failed && waiting.length === 0 && <p>Nothing is waiting.</p>}
      {waiting.map((ref) => photo(ref, true))}
    </section>
    {admin && <section className="card">
      <h2>Photos in use</h2>
      <p className="muted">Used without approval, for you to audit. A person appears here once they open a proctored test. Reject a photo that does not show the person named; if it is their LMS photo, LMS asks them for a new one the next time they use it. Newest first, with faces that look like someone else&apos;s at the top.</p>
      {!failed && inUse.length === 0 && <p>None yet.</p>}
      {inUse.map((ref) => photo(ref, false))}
      {inUse.length === 300 && <p className="muted">The latest 300 are shown.</p>}
    </section>}
  </main>;
}
