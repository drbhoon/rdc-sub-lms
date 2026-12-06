import { after } from "next/server";
import { db } from "@/lib/db";
import { processLate } from "@/lib/trainee-report-engine";
import { canUpload } from "@/lib/trainee-report-rules";
import { jsonError, readUpload, storeUpload } from "@/lib/trainee-report-service";

export const runtime = "nodejs";

/** The trainee uploads (or replaces) the month's report. If the cycle is already evaluated, this one is evaluated now. */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const a = await db.reportAssignment.findUnique({ where: { token: String((await params).token) }, include: { cycle: true } });
  if (!a) return jsonError("This link is not valid.", 404);
  if (!canUpload(a, a.cycle)) return jsonError("The last date for this report has passed. Please contact HR.", 403);
  const read = await readUpload(request);
  if ("error" in read) return jsonError(read.error, 400);
  await storeUpload(a, read.file, "trainee");
  after(() => processLate(a.id));
  return Response.json({ ok: true });
}
