import { TestPhotoButton } from "@/components/proctor-client";
import { withBase } from "@/lib/base-path";
import { env } from "@/lib/env";
import { formatIst } from "@/lib/ist";
import { listRefs, proctorConfigured, type ProctorRef } from "@/lib/proctor";
import { hasRole, requireUser } from "@/lib/session";

/**
 * The face a proctored test compares against. Taken live on this device (never from the gallery), with a short
 * head turn, and approved by the person's reporting manager or an LMS admin before it is used.
 */
export default async function TestPhotoPage() {
  const user = await requireUser();
  if (!user.employee) {
    return <main className="container"><section className="card"><h1>Test photo</h1><p>Only employees take proctored tests, so there is nothing to do here.</p></section></main>;
  }
  if (!proctorConfigured()) {
    return <main className="container"><section className="card"><h1>Test photo</h1><p>Proctoring is not set up on this server yet.</p></section></main>;
  }
  let refs: ProctorRef[] = [];
  let failed = false;
  let approvals = 0;
  try {
    [refs, approvals] = await Promise.all([
      listRefs({ personId: user.employee.employeeCode, limit: 10 }),
      listRefs({ approverEmail: user.email, status: "pending", limit: 50 }).then((list) => list.length),
    ]);
  } catch {
    failed = true;
  }
  const approved = refs.find((r) => r.status === "approved");
  const pending = refs.find((r) => r.status === "pending");
  const rejected = refs[0]?.status === "rejected" ? refs[0] : null;
  const admin = hasRole(user, "ADMIN");

  return <main className="container">
    <span className="badge">Proctored tests</span>
    <h1>Your test photo</h1>
    {failed && <p className="notice">The proctoring service did not answer. Please try again in a minute.</p>}
    <section className="card">
      <p>Some tests are proctored: the phone&apos;s camera checks that it is you taking them. They compare you with this photo.</p>
      <ul>
        <li>It is taken live with the front camera. Pictures from the gallery are not accepted.</li>
        <li>Face the camera in good light. When asked, turn your head a little left, then right.</li>
        <li>Your reporting manager approves it (an LMS administrator if you have none). Until then a proctored test notes that there is no approved photo.</li>
      </ul>
      {approved && <div className="proctor-row">
        <img className="proctor-photo" src={withBase(`/api/proctor/image?ref=${approved.id}`)} alt="Your approved test photo" />
        <div><strong>Approved</strong><p className="muted">By {approved.decided_by} on {approved.decided_at ? formatIst(new Date(approved.decided_at)) : "-"}. It is used for every proctored test.</p></div>
      </div>}
      {pending && <div className="proctor-row">
        <img className="proctor-photo" src={withBase(`/api/proctor/image?ref=${pending.id}`)} alt="Your new test photo" />
        <div><strong>Waiting for approval</strong><p className="muted">Sent {formatIst(new Date(pending.created_at))} to {pending.approver_email ?? "an LMS administrator"}.{approved ? " Your approved photo stays in use until then." : ""}</p></div>
      </div>}
      {rejected && <p className="error">Your last photo was not approved: {rejected.reason}. Please take a new one.</p>}
      {!failed && <TestPhotoButton base={env.PROCTOR_PUBLIC_PATH} label={approved || pending ? "Take a new test photo" : "Take my test photo"} />}
    </section>
    {(approvals > 0 || admin) && <section className="card">
      <h2>Photos you approve</h2>
      <p>{approvals > 0 ? `${approvals} test photo${approvals === 1 ? " is" : "s are"} waiting for you.` : "Nothing is waiting for you."} <a href={withBase("/learn/test-photo/approvals")}>Open approvals</a></p>
    </section>}
  </main>;
}
