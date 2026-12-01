import { loadStaffReelFeed } from "@/lib/staff-reel-feed";
import { currentUser } from "@/lib/session";

/** The next page of the reels feed, for the scroll that keeps going. */
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const offset = Math.max(0, Math.min(5000, Math.floor(Number(new URL(request.url).searchParams.get("offset")) || 0)));
  const feed = await loadStaffReelFeed(user.viewingAs?.employeeId ?? user.employeeId, offset);
  return Response.json(feed, { headers: { "Cache-Control": "private, no-store" } });
}
