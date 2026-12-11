import { db } from "@/lib/db";
import { sessionPhase } from "@/lib/ilt";
import type { NarratedSession } from "@/lib/ilt-narration";

/**
 * The sessions of a course a learner can still attend: published and approved, not cancelled, not over, on a
 * course that is live. The same rule as the invitations (shareSessions), so the two e-mails never disagree.
 */
export async function upcomingSessions(courseId: string, now = new Date()): Promise<NarratedSession[]> {
  const sessions = await db.iltSession.findMany({
    where: { courseId, cancelledAt: null, course: { status: "PUBLISHED", isActive: true }, lesson: { content: { isPublished: true, approvedAt: { not: null } } } },
    orderBy: { startsAt: "asc" },
    select: { title: true, startsAt: true, durationMinutes: true, meetUrl: true, instructorName: true, notes: true, cancelledAt: true },
  });
  return sessions.filter((session) => sessionPhase(session, now) !== "ended");
}
