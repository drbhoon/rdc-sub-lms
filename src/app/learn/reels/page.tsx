import { StaffReelFeed } from "@/components/staff-reel-feed";
import { requireUser } from "@/lib/session";
import { loadStaffReelFeed } from "@/lib/staff-reel-feed";

/**
 * Reels from your colleagues, one after another, best first. Open to everyone signed in.
 * Sending one is its own page in the menu (Upload reels). The rating an administrator gives is never read here.
 */
export default async function ReelsPage() {
  const user = await requireUser();
  const viewerId = user.viewingAs?.employeeId ?? user.employeeId;
  const feed = await loadStaffReelFeed(viewerId, 0);
  return <main className="container reels-page">
    <header className="home-head">
      <p className="muted">Share what we do at RDC</p>
      <h1>Reels</h1>
    </header>
    <section className="card">
      <StaffReelFeed first={feed.items} hasMore={feed.hasMore} canLike={Boolean(user.employeeId) && !user.viewingAs} />
    </section>
  </main>;
}
