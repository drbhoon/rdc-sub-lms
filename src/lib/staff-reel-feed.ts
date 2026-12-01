import { db } from "@/lib/db";
import { withBase } from "@/lib/base-path";
import { STAFF_REEL_PAGE } from "@/lib/staff-reels";

export type StaffReelItem = {
  id: string;
  title: string;
  caption: string | null;
  src: string;
  by: string;
  company: string;
  likes: number;
  liked: boolean;
  /** Your own reel: you cannot like it. */
  mine: boolean;
};

/**
 * One page of the feed. Highest rating first; among equal ratings the one that went live most recently first.
 * The rating decides the order but is never sent to the browser: only the order is.
 */
export async function loadStaffReelFeed(viewerEmployeeId: string | null, offset: number): Promise<{ items: StaffReelItem[]; hasMore: boolean }> {
  const rows = await db.staffReel.findMany({
    where: { status: "APPROVED", removedAt: null, storedKey: { not: null } },
    orderBy: [{ rating: { sort: "desc", nulls: "last" } }, { approvedAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: STAFF_REEL_PAGE + 1,
    select: {
      id: true, title: true, caption: true, storedKey: true, likeCount: true, employeeId: true,
      employee: { select: { name: true, company: { select: { name: true } } } },
      likes: viewerEmployeeId ? { where: { employeeId: viewerEmployeeId }, select: { id: true } } : false,
    },
  });
  const page = rows.slice(0, STAFF_REEL_PAGE);
  return {
    hasMore: rows.length > STAFF_REEL_PAGE,
    items: page.map((row) => ({
      id: row.id,
      title: row.title,
      caption: row.caption,
      src: withBase(`/api/files/${row.storedKey}`),
      by: row.employee.name,
      company: row.employee.company.name,
      likes: row.likeCount,
      liked: Array.isArray(row.likes) && row.likes.length > 0,
      mine: row.employeeId === viewerEmployeeId,
    })),
  };
}
