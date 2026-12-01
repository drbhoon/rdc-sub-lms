"use server";

import { Prisma, UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { deliverPendingReelStars } from "@/lib/reel-star-sender";
import { hasEffectiveRole } from "@/lib/roles";
import { requireRole, requireUser } from "@/lib/session";
import { likeMilestones, parseRating, STAFF_REEL_APPROVAL_STARS, STAFF_REEL_LIKES_PER_STAR } from "@/lib/staff-reels";
import { storage } from "@/lib/storage";

function refresh() {
  revalidatePath("/learn/reels");
  revalidatePath("/learn/send-reel");
  revalidatePath("/admin/reels");
  revalidatePath("/admin/reports/reels");
}

/** Send any Stars now owed to Rewards, after the response, so the person pressing a button never waits for it. */
function sendStarsSoon() {
  after(async () => { await deliverPendingReelStars().catch((error) => console.error("[reel-stars]", error instanceof Error ? error.message : error)); });
}

/**
 * Like or unlike a reel. One like each, no dislike, no comment. Your own reel cannot be liked.
 * Every 100 likes earns the uploader one more Star; a Star once earned is not taken back if a like is withdrawn.
 */
export async function toggleStaffReelLike(reelId: string): Promise<{ ok: boolean; liked: boolean; likes: number }> {
  const user = await requireUser();
  const employeeId = user.employeeId;
  const reel = await db.staffReel.findUnique({ where: { id: reelId }, select: { id: true, employeeId: true, status: true, removedAt: true, likeCount: true } });
  if (!employeeId || user.viewingAs || !reel || reel.status !== "APPROVED" || reel.removedAt || reel.employeeId === employeeId) {
    return { ok: false, liked: false, likes: reel?.likeCount ?? 0 };
  }
  const result = await db.$transaction(async (tx) => {
    const existing = await tx.staffReelLike.findUnique({ where: { reelId_employeeId: { reelId, employeeId } } });
    if (existing) {
      await tx.staffReelLike.delete({ where: { id: existing.id } });
      const updated = await tx.staffReel.update({ where: { id: reelId }, data: { likeCount: { decrement: 1 } }, select: { likeCount: true } });
      return { liked: false, likes: updated.likeCount };
    }
    await tx.staffReelLike.create({ data: { reelId, employeeId } });
    const updated = await tx.staffReel.update({ where: { id: reelId }, data: { likeCount: { increment: 1 } }, select: { likeCount: true } });
    const milestones = likeMilestones(updated.likeCount);
    if (milestones.length) {
      await tx.staffReelGrant.createMany({
        data: milestones.map((milestone) => ({ reelId, kind: "LIKES", milestone, stars: 1 })),
        skipDuplicates: true,
      });
    }
    return { liked: true, likes: updated.likeCount };
  }).catch(async (error) => {
    // A double tap landing twice at once hits the one-like-each rule: report where things stand.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const now = await db.staffReel.findUnique({ where: { id: reelId }, select: { likeCount: true } });
      return { liked: true, likes: now?.likeCount ?? 0 };
    }
    throw error;
  });
  if (result.liked && result.likes >= STAFF_REEL_LIKES_PER_STAR) sendStarsSoon();
  return { ok: true, ...result };
}

/** An administrator approves a waiting reel with a rating out of 10, or turns it down with a reason. */
export async function reviewStaffReel(formData: FormData): Promise<void> {
  const admin = await requireRole(UserRole.ADMIN);
  const reelId = String(formData.get("reelId") ?? "");
  const approve = String(formData.get("decision") ?? "") === "approve";
  const reel = await db.staffReel.findUnique({ where: { id: reelId } });
  if (!reel || reel.status !== "PENDING" || reel.removedAt) return;

  if (approve) {
    const rating = parseRating(formData.get("rating"));
    if (rating === null) throw new Error("Give the reel a rating from 1 to 10 before approving it.");
    await db.$transaction(async (tx) => {
      const changed = await tx.staffReel.updateMany({
        where: { id: reelId, status: "PENDING" },
        data: { status: "APPROVED", rating, approvedAt: new Date(), reviewedAt: new Date(), reviewedByUserId: admin.id, rejectionReason: null },
      });
      if (!changed.count) return;
      await tx.staffReelGrant.createMany({
        data: [{ reelId, kind: "APPROVAL", milestone: 0, stars: STAFF_REEL_APPROVAL_STARS }],
        skipDuplicates: true,
      });
    });
    await audit(admin.id, "STAFF_REEL_APPROVED", "StaffReel", reelId, { rating });
    sendStarsSoon();
  } else {
    const reason = String(formData.get("reason") ?? "").trim().slice(0, 300);
    if (reason.length < 3) throw new Error("Say briefly why the reel is not approved.");
    await db.staffReel.updateMany({
      where: { id: reelId, status: "PENDING" },
      data: { status: "REJECTED", rejectionReason: reason, reviewedAt: new Date(), reviewedByUserId: admin.id },
    });
    await audit(admin.id, "STAFF_REEL_REJECTED", "StaffReel", reelId, { reason });
  }
  refresh();
}

/** Change a live reel's rating (and so where it sits in the feed). Administrators only. */
export async function rateStaffReel(formData: FormData): Promise<void> {
  const admin = await requireRole(UserRole.ADMIN);
  const reelId = String(formData.get("reelId") ?? "");
  const rating = parseRating(formData.get("rating"));
  if (rating === null) throw new Error("A rating is a whole number from 1 to 10.");
  const changed = await db.staffReel.updateMany({ where: { id: reelId, status: "APPROVED" }, data: { rating } });
  if (changed.count) await audit(admin.id, "STAFF_REEL_RATED", "StaffReel", reelId, { rating });
  refresh();
}

/**
 * Take a reel down. Its owner may remove their own, and an administrator any. The file is deleted; the record
 * stays, so the month's count, its likes and the report remain true, and Stars already earned are not touched.
 */
export async function removeStaffReel(formData: FormData): Promise<void> {
  const user = await requireUser();
  if (user.viewingAs) return;
  const reel = await db.staffReel.findUnique({ where: { id: String(formData.get("reelId") ?? "") } });
  if (!reel || reel.removedAt) return;
  const isAdmin = hasEffectiveRole(user, UserRole.ADMIN);
  if (!isAdmin && reel.employeeId !== user.employeeId) return;
  await db.staffReel.update({ where: { id: reel.id }, data: { removedAt: new Date(), removedByUserId: user.id, storedKey: null } });
  if (reel.storedKey) await storage.delete(reel.storedKey).catch(() => undefined);
  await audit(user.id, "STAFF_REEL_REMOVED", "StaffReel", reel.id, { byOwner: reel.employeeId === user.employeeId, title: reel.title });
  refresh();
}
