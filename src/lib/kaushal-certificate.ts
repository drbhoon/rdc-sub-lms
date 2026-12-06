import "server-only";
import { db } from "@/lib/db";
import { isPassed, viewOf } from "@/lib/kaushal-attempts";
import { KAUSHAL_NAME, isKaushalType } from "@/lib/kaushal-rules";
import type { CertificateRecord } from "@/lib/certificate-record";
import type { CertificateVariant } from "@/lib/certificate-pdf";

/** The wording of a Kaushal skill certificate on the shared certificate design. */
export function kaushalVariant(finalScore: number | null): CertificateVariant {
  return { heading: "CERTIFICATE OF SKILL CERTIFICATION", verb: "has been certified in", dateLabel: "Certified on", note: finalScore !== null ? `Final score ${finalScore}%` : undefined };
}

/** A passed attempt as a certificate, or null when it is not passed, not theirs, or not an employee's. */
export async function getKaushalCertificate(attemptId: string, employeeId: string): Promise<{ record: CertificateRecord; variant: CertificateVariant } | null> {
  const attempt = await db.kaushalAttempt.findUnique({ where: { id: attemptId }, include: { employee: { include: { company: true } } } });
  if (!attempt || attempt.employeeId !== employeeId || !attempt.employee || !isKaushalType(attempt.type) || !isPassed(attempt)) return null;
  const view = viewOf(attempt);
  return {
    record: {
      certificateId: `KS-${attempt.id.slice(-8).toUpperCase()}`,
      companyName: attempt.employee.company.name,
      completedAt: attempt.evaluatedAt ?? attempt.submittedAt ?? attempt.startedAt,
      courseTitle: KAUSHAL_NAME[attempt.type],
      employeeCode: attempt.employee.employeeCode,
      employeeName: attempt.candidateName,
    },
    variant: kaushalVariant(view.final),
  };
}
