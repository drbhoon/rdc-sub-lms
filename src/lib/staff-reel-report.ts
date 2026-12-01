import { db } from "@/lib/db";
import { dateRangeWhere, type ReportPeriod } from "@/lib/report-period";

export type StaffReelReportRow = {
  sentAt: Date;
  month: string;
  employeeCode: string;
  employeeName: string;
  company: string;
  designation: string;
  title: string;
  status: string;
  rating: number | null;
  likes: number;
  starsSent: number;
  starsWaiting: number;
  seconds: number;
  approvedAt: Date | null;
  reviewedBy: string;
  reason: string;
  removedAt: Date | null;
  removedBy: string;
};

export type StaffReelPersonRow = {
  employeeCode: string; employeeName: string; company: string;
  sent: number; approved: number; notApproved: number; removed: number; likes: number; stars: number;
};

/** Every reel sent in the period, with who sent it, how it went and the Stars it earned. For the report page and its Excel. */
export async function loadStaffReelReport(period: ReportPeriod): Promise<{ rows: StaffReelReportRow[]; people: StaffReelPersonRow[] }> {
  const reels = await db.staffReel.findMany({
    where: { createdAt: dateRangeWhere(period) },
    orderBy: { createdAt: "desc" },
    take: 5000,
    include: {
      employee: { select: { employeeCode: true, name: true, designation: true, company: { select: { name: true } } } },
      grants: { select: { stars: true, status: true } },
    },
  });
  const userIds = [...new Set(reels.flatMap((reel) => [reel.reviewedByUserId, reel.removedByUserId]).filter((id): id is string => Boolean(id)))];
  const users = userIds.length
    ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, employee: { select: { name: true } } } })
    : [];
  const who = new Map(users.map((user) => [user.id, user.employee?.name ?? user.email]));

  const rows = reels.map((reel): StaffReelReportRow => ({
    sentAt: reel.createdAt,
    month: reel.uploadMonth,
    employeeCode: reel.employee.employeeCode,
    employeeName: reel.employee.name,
    company: reel.employee.company.name,
    designation: reel.employee.designation,
    title: reel.title,
    status: reel.removedAt ? "Removed" : reel.status === "PENDING" ? "Waiting" : reel.status === "APPROVED" ? "Live" : "Not approved",
    rating: reel.rating,
    likes: reel.likeCount,
    starsSent: reel.grants.filter((grant) => grant.status === "SENT").reduce((sum, grant) => sum + grant.stars, 0),
    starsWaiting: reel.grants.filter((grant) => grant.status !== "SENT").reduce((sum, grant) => sum + grant.stars, 0),
    seconds: Math.round(reel.durationSeconds),
    approvedAt: reel.approvedAt,
    reviewedBy: reel.reviewedByUserId ? who.get(reel.reviewedByUserId) ?? "" : "",
    reason: reel.rejectionReason ?? "",
    removedAt: reel.removedAt,
    removedBy: reel.removedByUserId ? who.get(reel.removedByUserId) ?? "" : "",
  }));

  const byPerson = new Map<string, StaffReelPersonRow>();
  for (const row of rows) {
    const person = byPerson.get(row.employeeCode) ?? { employeeCode: row.employeeCode, employeeName: row.employeeName, company: row.company, sent: 0, approved: 0, notApproved: 0, removed: 0, likes: 0, stars: 0 };
    person.sent += 1;
    if (row.status === "Live" || (row.status === "Removed" && row.approvedAt)) person.approved += 1;
    if (row.status === "Not approved") person.notApproved += 1;
    if (row.status === "Removed") person.removed += 1;
    person.likes += row.likes;
    person.stars += row.starsSent + row.starsWaiting;
    byPerson.set(row.employeeCode, person);
  }
  return { rows, people: [...byPerson.values()].sort((a, b) => b.stars - a.stars || b.likes - a.likes || a.employeeName.localeCompare(b.employeeName)) };
}
