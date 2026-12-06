import { db } from "@/lib/db";
import { canReview, checkRating } from "@/lib/trainee-report-rules";
import { jsonError } from "@/lib/trainee-report-service";

export const runtime = "nodejs";

/** The supervisor's rating and comments for one of their trainees. They may change them until their last date. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string; aid: string }> }) {
  const { token, aid } = await params;
  const sup = await db.reportSupervisor.findUnique({ where: { token }, include: { cycle: true } });
  if (!sup) return jsonError("Not found.", 404);
  const a = await db.reportAssignment.findFirst({ where: { id: aid, cycleId: sup.cycleId, supervisorCode: sup.supervisorCode }, select: { id: true, evalStatus: true } });
  if (!a) return jsonError("Not found.", 404);
  if (!canReview(sup.cycle)) return jsonError("The last date for ratings has passed. Please contact HR.", 403);
  if (a.evalStatus !== "done") return jsonError("This report has not been evaluated yet.", 400);
  const body = await request.json().catch(() => ({})) as { rating?: unknown; comments?: unknown };
  const checked = checkRating(body.rating, body.comments);
  if ("error" in checked) return jsonError(checked.error, 400);
  await db.reportAssignment.update({ where: { id: a.id }, data: { supervisorRating: checked.rating, supervisorComments: checked.comments, reviewedAt: new Date() } });
  return Response.json({ ok: true });
}
