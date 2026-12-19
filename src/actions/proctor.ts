"use server";

import { revalidatePath } from "next/cache";
import { UserRole } from "@prisma/client";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { decideRef, listRefs, setProctorConfig, setProctored } from "@/lib/proctor";
import { hasRole, requireRole, requireUser } from "@/lib/session";

/**
 * Approve or reject a test photo. The person's reporting manager (the approver named when the photo was taken)
 * or an LMS admin may decide; nobody decides on their own photo.
 */
export async function decideTestPhoto(formData: FormData) {
  const user = await requireUser();
  if (user.viewingAs) throw new Error("Nothing can be changed while viewing another person's account.");
  const refId = String(formData.get("refId") ?? "");
  const decision = String(formData.get("decision") ?? "");
  const reason = String(formData.get("reason") ?? "").trim().slice(0, 300);
  if (decision !== "approve" && decision !== "reject") throw new Error("Invalid decision.");
  if (decision === "reject" && !reason) throw new Error("Please say why the photo is rejected, so the person can fix it.");
  const [ref] = await listRefs({ id: refId });
  if (!ref || ref.status !== "pending") { revalidatePath("/learn/test-photo/approvals"); return; }
  const isApprover = Boolean(ref.approver_email && ref.approver_email === user.email.toLowerCase());
  if (!isApprover && !hasRole(user, UserRole.ADMIN)) throw new Error("You are not the approver for this photo.");
  if (user.employee && ref.person_id === user.employee.employeeCode) throw new Error("Your own test photo has to be approved by someone else.");
  // Audit first: LMS refuses database writes on a read-only (view-as) request, and that must stop the change
  // before it reaches the proctor service, not after.
  await audit(user.id, decision === "approve" ? "PROCTOR_PHOTO_APPROVED" : "PROCTOR_PHOTO_REJECTED", "ProctorRef", refId, { personId: ref.person_id, reason: reason || null, asAdmin: !isApprover });
  await decideRef(refId, decision, user.email, reason || undefined);
  revalidatePath("/learn/test-photo/approvals");
  revalidatePath("/admin/proctoring");
}

/** Switch proctoring on or off for one assessment. */
export async function setAssessmentProctored(formData: FormData) {
  const actor = await requireRole(UserRole.ADMIN);
  const assessmentId = String(formData.get("assessmentId") ?? "");
  const proctored = formData.get("proctored") === "on";
  const assessment = await db.assessment.findUniqueOrThrow({ where: { id: assessmentId }, select: { id: true, courseId: true } });
  await audit(actor.id, proctored ? "PROCTORING_ON" : "PROCTORING_OFF", "Assessment", assessment.id, { courseId: assessment.courseId });
  await setProctored(assessment.id, proctored, actor.email);
  revalidatePath("/admin/proctoring");
}

/**
 * The match threshold. Watch mode only for now: enforcing needs the "answers held until an admin reviews" step,
 * which is not built yet, so this action refuses to switch it on.
 */
export async function setProctorThreshold(formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const threshold = Number(formData.get("threshold"));
  if (!Number.isFinite(threshold) || threshold < 0.2 || threshold > 0.8) throw new Error("The threshold must be between 0.20 and 0.80.");
  await audit(actor.id, "PROCTOR_THRESHOLD_SET", "ProctorConfig", "lms", { threshold });
  await setProctorConfig({ mode: "watch", threshold }, actor.email);
  revalidatePath("/admin/proctoring");
}
