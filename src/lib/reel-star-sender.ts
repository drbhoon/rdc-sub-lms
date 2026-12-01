import { db } from "@/lib/db";
import { MAX_GRANT_ATTEMPTS, postGrant, retryDelayMinutes, type GrantToSend } from "@/lib/reel-star-delivery";
import { STAFF_REEL_LIKES_PER_STAR } from "@/lib/staff-reels";

/** Send every due Star grant to Rewards. Safe to call from anywhere, any number of times. */
export async function deliverPendingReelStars(limit = 20): Promise<{ sent: number; waiting: number; failed: number }> {
  const due = await db.staffReelGrant.findMany({
    where: { status: "PENDING", nextAttemptAt: { lte: new Date() } },
    orderBy: { createdAt: "asc" },
    take: limit,
    include: { reel: { include: { employee: { select: { email: true, employeeCode: true } } } } },
  });
  let sent = 0;
  let waiting = 0;
  let failed = 0;
  for (const grant of due) {
    // Claim it for a couple of minutes, so the web app and the worker do not both send the same one.
    const claimed = await db.staffReelGrant.updateMany({
      where: { id: grant.id, status: "PENDING", nextAttemptAt: { lte: new Date() } },
      data: { nextAttemptAt: new Date(Date.now() + 2 * 60_000) },
    });
    if (!claimed.count) continue;
    const payload: GrantToSend = {
      ref: `lms-reel:${grant.reelId}:${grant.kind}:${grant.milestone}`,
      email: grant.reel.employee.email,
      employeeCode: grant.reel.employee.employeeCode,
      stars: grant.stars,
      title: grant.reel.title,
      reason: grant.kind === "APPROVAL" ? "approved" : "likes",
      ...(grant.kind === "LIKES" ? { likes: grant.milestone * STAFF_REEL_LIKES_PER_STAR } : {}),
    };
    const answer = await postGrant(payload);
    if (answer.delivered) {
      await db.staffReelGrant.update({ where: { id: grant.id }, data: { status: "SENT", sentAt: new Date(), lastError: null } });
      sent += 1;
      continue;
    }
    const attempts = grant.attempts + 1;
    const giveUp = attempts >= MAX_GRANT_ATTEMPTS;
    await db.staffReelGrant.update({
      where: { id: grant.id },
      data: {
        attempts, lastError: answer.error.slice(0, 300),
        status: giveUp ? "FAILED" : "PENDING",
        nextAttemptAt: new Date(Date.now() + retryDelayMinutes(attempts) * 60_000),
      },
    });
    if (giveUp) failed += 1; else waiting += 1;
  }
  return { sent, waiting, failed };
}
