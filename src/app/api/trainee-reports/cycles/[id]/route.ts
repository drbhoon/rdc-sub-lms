import { UserRole } from "@prisma/client";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { routeUserWithRole } from "@/lib/route-auth";
import { endOfDayIst } from "@/lib/trainee-report-rules";
import { cycleView, jsonError } from "@/lib/trainee-report-service";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  if (!await routeUserWithRole(UserRole.ADMIN)) return jsonError("Not allowed.", 403);
  const view = await cycleView((await params).id);
  return view ? Response.json(view) : jsonError("Cycle not found.", 404);
}

/** Changes the month and either last date. A later date earns a fresh reminder. */
export async function PATCH(request: Request, { params }: Context) {
  const user = await routeUserWithRole(UserRole.ADMIN);
  if (!user) return jsonError("Not allowed.", 403);
  const cycle = await db.reportCycle.findUnique({ where: { id: (await params).id } });
  if (!cycle) return jsonError("Cycle not found.", 404);
  const body = await request.json().catch(() => ({})) as { period_label?: string; submit_by?: string; review_by?: string };
  const data: Record<string, unknown> = {};

  if (body.period_label !== undefined) {
    const period = String(body.period_label || "").trim().slice(0, 60);
    if (!period) return jsonError("The month cannot be blank.", 400);
    data.periodLabel = period;
  }
  let submitBy = new Date(cycle.submitBy);
  if (body.submit_by !== undefined) {
    if (cycle.status !== "collecting") return jsonError("Reports are already evaluated. Reopen individual trainees instead.", 400);
    const next = endOfDayIst(body.submit_by);
    if (!next) return jsonError("Invalid date for trainees.", 400);
    submitBy = next;
    data.submitBy = next;
    if (next > cycle.submitBy) data.traineesRemindedAt = null;
  }
  if (body.review_by !== undefined) {
    const reviewBy = endOfDayIst(body.review_by);
    if (!reviewBy) return jsonError("Invalid date for supervisors.", 400);
    if (reviewBy <= submitBy) return jsonError("The supervisors' date must be after the trainees' date.", 400);
    data.reviewBy = reviewBy;
    if (reviewBy > cycle.reviewBy) data.supervisorsRemindedAt = null;
  }
  if (Object.keys(data).length) {
    await db.reportCycle.update({ where: { id: cycle.id }, data });
    await audit(user.id, "TRAINEE_REPORT_CYCLE_CHANGED", "ReportCycle", cycle.id, { track: cycle.track, period: cycle.periodLabel, changed: Object.keys(data) });
  }
  return Response.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: Context) {
  const user = await routeUserWithRole(UserRole.ADMIN);
  if (!user) return jsonError("Not allowed.", 403);
  const id = (await params).id;
  const cycle = await db.reportCycle.findUnique({ where: { id } });
  if (!cycle) return jsonError("Cycle not found.", 404);
  await db.reportCycle.delete({ where: { id } });
  await audit(user.id, "TRAINEE_REPORT_CYCLE_DELETED", "ReportCycle", id, { track: cycle.track, period: cycle.periodLabel });
  return Response.json({ ok: true });
}
