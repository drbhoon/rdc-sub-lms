import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { routeUserWithRole } from "@/lib/route-auth";
import { reportHtml, reportPdf } from "@/lib/trainee-report-render";
import { fileResponse, jsonError, pdfResponse } from "@/lib/trainee-report-service";

export const runtime = "nodejs";

/** One trainee's documents for HR: the report as uploaded, the AI evaluation as a PDF, and as HTML for the screen. */
export async function GET(_request: Request, { params }: { params: Promise<{ aid: string; what: string }> }) {
  if (!await routeUserWithRole(UserRole.ADMIN)) return jsonError("Not allowed.", 403);
  const { aid, what } = await params;
  const a = await db.reportAssignment.findUnique({ where: { id: aid }, include: { cycle: true } });
  if (!a) return jsonError("Not found.", 404);
  if (what === "file") return fileResponse(a);
  if (!a.aiResult) return jsonError("Not evaluated yet.", 404);
  if (what === "report.pdf") return pdfResponse(await reportPdf(a, a.cycle, { withSupervisor: true }), `AI_Evaluation_${a.traineeCode}_${a.cycle.periodLabel}`);
  if (what === "report-html") return Response.json({ html: reportHtml(a, a.cycle, { withSupervisor: true }) });
  return jsonError("Not found.", 404);
}
