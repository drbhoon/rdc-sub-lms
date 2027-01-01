import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { kaushalPlans } from "@/lib/kaushal-automation";
import { FUNCTIONS, type KaushalFunction } from "@/lib/kaushal-scheme";

export type SelfEnrolResult = { ok: true; added: KaushalFunction[] } | { ok: false; reason: "not-member" | "not-open" };

/**
 * A member adds one of their open Kaushal courses, or all of them ("all"). Used by the Add buttons on My Kaushal and
 * by the e-mail links (/learn/kaushal/add/<function>), which add the course straight after sign-in. Only courses still
 * open to them (not Green, not already enrolled, published) can be added; adding twice changes nothing.
 */
export async function addKaushalCourses(employeeId: string, userId: string, wanted: string): Promise<SelfEnrolResult> {
  const { plans, courses } = await kaushalPlans(new Date(), employeeId);
  const mine = plans[0];
  if (!mine) return { ok: false, reason: "not-member" };
  const chosen = wanted === "all" ? mine.plan.offer : mine.plan.offer.filter((fn) => fn === wanted);
  const added: KaushalFunction[] = [];
  for (const fn of chosen) {
    const course = courses[fn];
    if (!course) continue;
    await db.enrollment.upsert({
      where: { employeeId_courseId: { employeeId, courseId: course.id } },
      create: { employeeId, courseId: course.id },
      update: {},
    });
    await audit(userId, "KAUSHAL_SELF_ENROLLED", "Course", course.id, { function: fn });
    added.push(fn);
  }
  return added.length ? { ok: true, added } : { ok: false, reason: "not-open" };
}

export const isAddTarget = (value: string): value is KaushalFunction | "all" => value === "all" || (FUNCTIONS as readonly string[]).includes(value);
