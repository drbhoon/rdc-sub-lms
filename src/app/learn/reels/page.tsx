import { StaffReelFeed } from "@/components/staff-reel-feed";
import { requireUser } from "@/lib/session";
import { loadStaffReelFeed } from "@/lib/staff-reel-feed";

/**
 * Reels from your colleagues, one after another, best first. Open to everyone signed in.
 * Sending one is its own page in the menu (Upload reels). The rating an administrator gives is never read here.
 * The page is exactly one screen tall (see globals.css), so each reel's Like button is always in view.
 */
export default async function ReelsPage() {
  const user = await requireUser();
  const viewerId = user.viewingAs?.employeeId ?? user.employeeId;
  const feed = await loadStaffReelFeed(viewerId, 0);
  return <main className="container reel-watch">
    <StaffReelFeed first={feed.items} hasMore={feed.hasMore} canLike={Boolean(user.employeeId) && !user.viewingAs} />
  </main>;
}
