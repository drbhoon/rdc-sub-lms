import { removeStaffReel } from "@/actions/staff-reels";
import { ConfirmFormButton } from "@/components/confirm-form-button";
import { CopyLink } from "@/components/copy-link";
import { StaffReelUploadForm } from "@/components/staff-reel-upload-form";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { formatIst } from "@/lib/ist";
import { requireUser } from "@/lib/session";
import { STAFF_REEL_MAX_PER_MONTH, STAFF_REEL_RULES, staffReelMonth } from "@/lib/staff-reels";

const STATUS_LABEL = { PENDING: "Waiting for approval", APPROVED: "Live", REJECTED: "Not approved" } as const;

/** Upload reels: the rules, the form, and how each of your own reels is doing. Open to everyone with an employee record. */
export default async function SendReelPage() {
  const user = await requireUser();
  const employeeId = user.viewingAs ? null : user.employeeId;
  const mine = employeeId
    ? await db.staffReel.findMany({
      where: { employeeId },
      orderBy: { createdAt: "desc" },
      take: 100,
      // The rating is deliberately not read: the person who sent a reel never sees it.
      select: {
        id: true, title: true, status: true, rejectionReason: true, removedAt: true, likeCount: true, createdAt: true, uploadMonth: true,
        grants: { where: { status: { not: "FAILED" } }, select: { stars: true } },
      },
    })
    : [];
  const reelsLink = `${env.APP_URL.replace(/[/]$/, "")}/learn/reels`;
  const month = staffReelMonth(new Date());
  const remaining = Math.max(0, STAFF_REEL_MAX_PER_MONTH - mine.filter((reel) => reel.uploadMonth === month).length);
  const stars = mine.reduce((sum, reel) => sum + reel.grants.reduce((total, grant) => total + grant.stars, 0), 0);

  return <main className="container reels-page">
    <header className="home-head">
      <p className="muted">Share what we do at RDC</p>
      <h1>Upload reels</h1>
    </header>
    <section className="card">
      <h2>Link to Reels</h2>
      <p className="muted">Send this one link to colleagues. It opens Reels directly: anyone whose e-mail is recognised signs in with a code and lands on Reels. Anyone else is not let in.</p>
      <CopyLink href={reelsLink} />
    </section>
    <section className="card">
      <h2>Rules</h2>
      <ol className="reel-rules">{STAFF_REEL_RULES.map((rule) => <li key={rule}>{rule}</li>)}</ol>
    </section>
    <section className="card">
      <h2>Your reel</h2>
      {employeeId
        ? <StaffReelUploadForm remaining={remaining} />
        : <p>Reels can be sent by staff with an employee record, and not while viewing another person&apos;s account.</p>}
    </section>
    {employeeId && <section className="card">
      <h2>Your reels</h2>
      {mine.length ? <>
        <p className="muted">Prerna Stars earned from your reels so far: <strong>{stars}</strong>.</p>
        <div className="table-wrap"><table className="table-compact stack-table">
          <thead><tr><th>Reel</th><th>Sent</th><th>Status</th><th>Likes</th><th></th></tr></thead>
          <tbody>{mine.map((reel) => <tr key={reel.id}>
            <td data-label="Reel"><strong>{reel.title}</strong></td>
            <td data-label="Sent">{formatIst(reel.createdAt)}</td>
            <td data-label="Status">
              {reel.removedAt ? "Removed" : STATUS_LABEL[reel.status]}
              {!reel.removedAt && reel.status === "REJECTED" && reel.rejectionReason && <><span className="sub">{reel.rejectionReason}</span></>}
            </td>
            <td data-label="Likes">{reel.likeCount}</td>
            <td>{!reel.removedAt && <ConfirmFormButton action={removeStaffReel} fields={{ reelId: reel.id }} label="Remove" className="secondary small"
              question="Remove this reel? It will no longer be watched by anyone, and it still counts towards this month's reels. Stars you have already earned stay with you." />}</td>
          </tr>)}</tbody>
        </table></div>
      </> : <p className="muted">You have not sent a reel yet.</p>}
    </section>}
  </main>;
}
