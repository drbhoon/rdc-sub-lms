import { decideTestPhoto } from "@/actions/proctor";
import { withBase } from "@/lib/base-path";
import { formatIst } from "@/lib/ist";
import { listRefs, proctorConfigured, type ProctorRef } from "@/lib/proctor";
import { hasRole, requireUser } from "@/lib/session";

/** Test photos waiting for this manager (or, for an LMS admin, every one waiting). */
export default async function TestPhotoApprovalsPage() {
  const user = await requireUser();
  const admin = hasRole(user, "ADMIN");
  if (!proctorConfigured()) return <main className="container"><section className="card"><h1>Test photo approvals</h1><p>Proctoring is not set up on this server yet.</p></section></main>;
  let refs: ProctorRef[] = [];
  let failed = false;
  try {
    refs = await listRefs(admin ? { status: "pending", limit: 300 } : { approverEmail: user.email, status: "pending", limit: 300 });
  } catch {
    failed = true;
  }
  const mine = user.employee?.employeeCode;

  return <main className="container">
    <span className="badge">Proctored tests</span>
    <h1>Test photo approvals</h1>
    <p className="muted">Approve a photo only if it clearly shows the person named: you know them, or it matches their ID. {admin ? "As an LMS administrator you see every photo waiting." : ""}</p>
    {failed && <p className="notice">The proctoring service did not answer. Please try again in a minute.</p>}
    <section className="card">
      {!failed && refs.length === 0 && <p>Nothing is waiting.</p>}
      {refs.map((ref) => <div className="proctor-row" key={ref.id}>
        <img className="proctor-photo" src={withBase(`/api/proctor/image?ref=${ref.id}`)} alt={`Test photo of ${ref.name ?? ref.person_id}`} />
        <div>
          <strong>{ref.name ?? "-"}</strong> <span className="muted">{ref.person_id}</span>
          <p className="muted">Taken {formatIst(new Date(ref.created_at))}. Approver: {ref.approver_email ?? "an LMS administrator"}.</p>
          {ref.duplicates.length > 0 && <p className="error">This face looks like {ref.duplicates.map((d) => `${d.name ?? "?"} (${d.person_id})`).join(", ")}. Check before approving: it may be someone else&apos;s face.</p>}
          {ref.person_id === mine ? <p className="muted">This is your own photo: someone else approves it.</p> : <>
            <form action={decideTestPhoto}>
              <input type="hidden" name="refId" value={ref.id} />
              <input type="hidden" name="decision" value="approve" />
              <button type="submit">Approve</button>
            </form>
            <form action={decideTestPhoto}>
              <input type="hidden" name="refId" value={ref.id} />
              <input type="hidden" name="decision" value="reject" />
              <input name="reason" required maxLength={300} placeholder="Why not? (shown to them)" aria-label="Reason for rejecting" />
              <button type="submit" className="secondary">Reject</button>
            </form>
          </>}
        </div>
      </div>)}
    </section>
  </main>;
}
