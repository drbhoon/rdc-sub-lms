import { db } from "@/lib/db";
import { reportFileName, reportPdf } from "@/lib/kaushal-results";
import { hasEffectiveRole } from "@/lib/roles";
import { currentUser } from "@/lib/session";

export const runtime = "nodejs";

/** One person's Kaushal result as a PDF, for HR. */
export async function GET(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const user = await currentUser();
  if (!user || !hasEffectiveRole(user, "ADMIN")) return new Response("Forbidden", { status: 403 });
  const { attemptId } = await context.params;
  const attempt = await db.kaushalAttempt.findUnique({ where: { id: attemptId } });
  if (!attempt) return new Response("Not found", { status: 404 });
  if (attempt.status !== "SUBMITTED") return new Response("This assessment has not been finished yet.", { status: 400 });
  const pdf = await reportPdf(attempt);
  const download = new URL(request.url).searchParams.get("download");
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${reportFileName(attempt)}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
