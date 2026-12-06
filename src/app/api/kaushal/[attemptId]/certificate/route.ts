import { createCertificatePdf } from "@/lib/certificate-pdf";
import { audit } from "@/lib/audit";
import { getKaushalCertificate } from "@/lib/kaushal-certificate";
import { db } from "@/lib/db";
import { hasEffectiveRole } from "@/lib/roles";
import { currentUser } from "@/lib/session";

export const runtime = "nodejs";

const part = (value: string) => value.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "kaushal";

/** The Kaushal skill certificate for a passed attempt: the learner's own, or any learner's for an administrator. */
export async function GET(_request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { attemptId } = await context.params;
  const attempt = await db.kaushalAttempt.findUnique({ where: { id: attemptId }, select: { employeeId: true } });
  if (!attempt?.employeeId) return new Response("Certificate not available", { status: 404 });
  const forOther = attempt.employeeId !== user.employeeId;
  if (forOther && (user.viewingAs || !hasEffectiveRole(user, "ADMIN"))) return new Response("Forbidden", { status: 403 });

  const certificate = await getKaushalCertificate(attemptId, attempt.employeeId);
  if (!certificate) return new Response("Certificate not available: this Kaushal attempt has not been passed.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  if (forOther) await audit(user.id, "KAUSHAL_CERTIFICATE_DOWNLOADED_BY_ADMIN", "KaushalAttempt", attemptId, { certificateId: certificate.record.certificateId });

  const pdf = await createCertificatePdf(certificate.record, certificate.variant);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="RDC-kaushal-${part(certificate.record.employeeCode)}-${part(certificate.record.courseTitle)}.pdf"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
