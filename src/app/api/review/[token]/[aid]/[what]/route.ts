import { db } from "@/lib/db";
import { reportPdf } from "@/lib/trainee-report-render";
import { fileResponse, jsonError, pdfResponse } from "@/lib/trainee-report-service";

export const runtime = "nodejs";

/** A supervisor downloads a trainee's report as uploaded, or the AI evaluation (without their own rating, and without red flags). */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string; aid: string; what: string }> }) {
  const { token, aid, what } = await params;
  const sup = await db.reportSupervisor.findUnique({ where: { token }, include: { cycle: true } });
  if (!sup) return jsonError("Not found.", 404);
  const a = await db.reportAssignment.findFirst({ where: { id: aid, cycleId: sup.cycleId, supervisorCode: sup.supervisorCode } });
  if (!a) return jsonError("Not found.", 404);
  if (what === "file") return fileResponse(a);
  if (what === "report.pdf") {
    if (!a.aiResult) return jsonError("Not evaluated yet.", 404);
    return pdfResponse(await reportPdf(a, sup.cycle, { withSupervisor: false }), `AI_Evaluation_${a.traineeCode}_${sup.cycle.periodLabel}`);
  }
  return jsonError("Not found.", 404);
}
