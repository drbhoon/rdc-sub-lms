import { db } from "@/lib/db";
import { reportHtml } from "@/lib/trainee-report-render";
import { TRACK_NAME, canReview, isTrack } from "@/lib/trainee-report-rules";
import { ASSIGNMENT_SELECT, flagsOf, jsonError } from "@/lib/trainee-report-service";

export const runtime = "nodejs";

/** A supervisor's link: every trainee they supervise in this cycle, with the AI assessment and any red flags. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const sup = await db.reportSupervisor.findUnique({ where: { token: String((await params).token) }, include: { cycle: true } });
  if (!sup) return jsonError("This link is not valid. Please check it, or ask HR for a new one.", 404);
  const rows = await db.reportAssignment.findMany({
    where: { cycleId: sup.cycleId, supervisorCode: sup.supervisorCode },
    select: { ...ASSIGNMENT_SELECT, aiResult: true }, orderBy: { traineeName: "asc" },
  });
  const cycle = sup.cycle;
  return Response.json({
    supervisorName: sup.supervisorName,
    track: isTrack(cycle.track) ? TRACK_NAME[cycle.track] : cycle.track,
    periodLabel: cycle.periodLabel,
    reviewBy: cycle.reviewBy,
    canReview: canReview(cycle),
    evaluated: cycle.status === "reviewing",
    trainees: rows.map((a) => ({
      id: a.id,
      traineeName: a.traineeName,
      traineeCode: a.traineeCode,
      traineeLocation: a.traineeLocation,
      traineeDesignation: a.traineeDesignation,
      submittedAt: a.submittedAt,
      fileName: a.fileName,
      evaluated: a.evalStatus === "done",
      aiPercent: a.aiPercent,
      aiPoints: a.aiPoints,
      flags: flagsOf(a.flags),
      reportHtml: a.evalStatus === "done" ? reportHtml(a, cycle) : null,
      supervisorRating: a.supervisorRating,
      supervisorComments: a.supervisorComments,
      reviewedAt: a.reviewedAt,
    })),
  });
}
