import { Film } from "lucide-react";
import { UserRole } from "@prisma/client";
import Link from "next/link";
import { rateStaffReel, removeStaffReel, reviewStaffReel } from "@/actions/staff-reels";
import { AdminHero } from "@/components/admin-ui";
import { ConfirmFormButton } from "@/components/confirm-form-button";
import { CopyLink } from "@/components/copy-link";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { formatIst } from "@/lib/ist";
import { requireRole } from "@/lib/session";
import { STAFF_REEL_MAX_RATING } from "@/lib/staff-reels";

const RATINGS = Array.from({ length: STAFF_REEL_MAX_RATING }, (_, index) => index + 1);

/** Staff reels, for an administrator: approve (with a rating out of 10) or turn down what is waiting, and look after what is live. */
export default async function AdminReelsPage() {
  await requireRole(UserRole.ADMIN);
  const reelsLink = `${env.APP_URL.replace(/[/]$/, "")}/learn/reels`;
  const include = { employee: { select: { name: true, employeeCode: true, company: { select: { name: true } } } } } as const;
  const [waiting, live, past] = await Promise.all([
    db.staffReel.findMany({ where: { status: "PENDING", removedAt: null }, include, orderBy: { createdAt: "asc" }, take: 100 }),
    db.staffReel.findMany({
      where: { status: "APPROVED", removedAt: null }, include,
      orderBy: [{ rating: { sort: "desc", nulls: "last" } }, { approvedAt: "desc" }], take: 200,
    }),
    db.staffReel.findMany({ where: { OR: [{ status: "REJECTED" }, { removedAt: { not: null } }] }, include, orderBy: { updatedAt: "desc" }, take: 50 }),
  ]);

  return <main className="container">
    <AdminHero icon={Film} title="Reel review" subtitle="Approve staff reels, rate them out of 10 (the sender never sees the rating) and look after what is live.">
      <Link className="button hero-button" href="/admin/reports/reels">Reel report</Link>
    </AdminHero>

    <section className="card">
      <h2>Link to Reels</h2>
      <p className="muted">Send this one link to colleagues. It opens Reels directly: anyone whose e-mail is recognised signs in with a code and lands on Reels. Anyone else is not let in.</p>
      <CopyLink href={reelsLink} />
    </section>
    <section className="card">
      <h2>Waiting for approval ({waiting.length})</h2>
      {waiting.length ? <div className="reel-review-list">{waiting.map((reel) => <article className="reel-review" key={reel.id}>
        <video className="reel-review-video" controls preload="metadata" playsInline src={withBase(`/api/files/${reel.storedKey}`)} />
        <div className="reel-review-body">
          <h3>{reel.title}</h3>
          {reel.caption && <p>{reel.caption}</p>}
          <p className="muted">{reel.employee.name} ({reel.employee.employeeCode}) · {reel.employee.company.name} · sent {formatIst(reel.createdAt)} · {Math.round(reel.durationSeconds)} seconds</p>
          <form action={reviewStaffReel} className="reel-review-form">
            <input type="hidden" name="reelId" value={reel.id} />
            <input type="hidden" name="decision" value="approve" />
            <label>Rating (out of {STAFF_REEL_MAX_RATING})
              <select name="rating" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {RATINGS.map((rating) => <option key={rating} value={rating}>{rating}</option>)}
              </select>
            </label>
            <button>Approve and go live</button>
          </form>
          <form action={reviewStaffReel} className="reel-review-form">
            <input type="hidden" name="reelId" value={reel.id} />
            <input type="hidden" name="decision" value="reject" />
            <label>Reason, shown to the sender<input name="reason" required minLength={3} maxLength={300} placeholder="Not relevant to RDC" /></label>
            <button className="secondary">Do not approve</button>
          </form>
        </div>
      </article>)}</div> : <p className="muted">Nothing is waiting.</p>}
    </section>

    <section className="card">
      <h2>Live ({live.length})</h2>
      {live.length ? <div className="table-wrap"><table className="table-compact stack-table">
        <thead><tr><th>Reel</th><th>Sent by</th><th>Likes</th><th>Rating</th><th>Live since</th><th></th></tr></thead>
        <tbody>{live.map((reel) => <tr key={reel.id}>
          <td data-label="Reel"><a href={withBase(`/api/files/${reel.storedKey}`)} target="_blank" rel="noreferrer"><strong>{reel.title}</strong></a></td>
          <td data-label="Sent by">{reel.employee.name}<span className="sub">{reel.employee.company.name}</span></td>
          <td data-label="Likes">{reel.likeCount}</td>
          <td data-label="Rating">
            <form action={rateStaffReel} className="inline-form">
              <input type="hidden" name="reelId" value={reel.id} />
              <select name="rating" defaultValue={String(reel.rating ?? "")} aria-label={`Rating for ${reel.title}`}>
                {RATINGS.map((rating) => <option key={rating} value={rating}>{rating}</option>)}
              </select>
              <button className="secondary">Save</button>
            </form>
          </td>
          <td data-label="Live since">{reel.approvedAt ? formatIst(reel.approvedAt) : ""}</td>
          <td><ConfirmFormButton action={removeStaffReel} fields={{ reelId: reel.id }} label="Remove" className="danger small"
            question="Remove this reel? Nobody will be able to watch it. Stars already earned stay with the sender." /></td>
        </tr>)}</tbody>
      </table></div> : <p className="muted">No reel is live yet.</p>}
    </section>

    {past.length > 0 && <section className="card">
      <h2>Not approved or removed</h2>
      <div className="table-wrap"><table className="table-compact stack-table">
        <thead><tr><th>Reel</th><th>Sent by</th><th>What happened</th></tr></thead>
        <tbody>{past.map((reel) => <tr key={reel.id}>
          <td data-label="Reel">{reel.title}</td>
          <td data-label="Sent by">{reel.employee.name}</td>
          <td data-label="What happened">{reel.removedAt ? `Removed ${formatIst(reel.removedAt)}` : `Not approved${reel.rejectionReason ? `: ${reel.rejectionReason}` : ""}`}</td>
        </tr>)}</tbody>
      </table></div>
    </section>}
  </main>;
}
