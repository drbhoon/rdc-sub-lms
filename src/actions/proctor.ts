"use server";

import { revalidatePath } from "next/cache";
import { AssessmentKind, UserRole } from "@prisma/client";
import { settleStopped, stoppedAndWaiting, submitAttempt } from "@/lib/assessment-attempts";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { grantFinalAttempt } from "@/lib/final-schedule";
import { decideRef, listRefs, proctorConfig, sessionDetail, setProctorConfig, setProctored } from "@/lib/proctor";
import { hasRole, requireRole, requireUser } from "@/lib/session";

/**
 * Approve or reject a test photo. The person's reporting manager (the approver named when the photo was taken)
 * or an LMS admin may decide; nobody decides on their own photo. Photos are pre-approved (2026-12-25), so what an
 * admin mostly does here is audit: reject one already in use. When that was the person's LMS photo, they are asked
 * for a new one the next time they open LMS, since the old one would only be taken over again.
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
  const auditing = decision === "reject" && ref?.status === "approved" && hasRole(user, UserRole.ADMIN);
  if (!ref || (ref.status !== "pending" && !auditing)) { revalidatePath("/learn/test-photo/approvals"); return; }
  const isApprover = Boolean(ref.approver_email && ref.approver_email === user.email.toLowerCase());
  if (!isApprover && !hasRole(user, UserRole.ADMIN)) throw new Error("You are not the approver for this photo.");
  if (user.employee && ref.person_id === user.employee.employeeCode) throw new Error("Your own test photo has to be approved by someone else.");
  // Audit first: LMS refuses database writes on a read-only (view-as) request, and that must stop the change
  // before it reaches the proctor service, not after.
  await audit(user.id, decision === "approve" ? "PROCTOR_PHOTO_APPROVED" : "PROCTOR_PHOTO_REJECTED", "ProctorRef", refId, { personId: ref.person_id, reason: reason || null, asAdmin: !isApprover });
  await decideRef(refId, decision, user.email, reason || undefined);
  if (decision === "reject" && ref.source === "profile") {
    await db.userPhoto.updateMany({ where: { user: { employee: { is: { employeeCode: ref.person_id } } } }, data: { unlockedAt: new Date(), unlockedById: user.id } });
  }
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

/** The match threshold. */
export async function setProctorThreshold(formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const threshold = Number(formData.get("threshold"));
  if (!Number.isFinite(threshold) || threshold < 0.2 || threshold > 0.8) throw new Error("The threshold must be between 0.20 and 0.80.");
  const { mode } = await proctorConfig();
  await audit(actor.id, "PROCTOR_THRESHOLD_SET", "ProctorConfig", "lms", { threshold });
  await setProctorConfig({ mode, threshold }, actor.email);
  revalidatePath("/admin/proctoring");
}

/** Watch only, or stop tests for clear violations. Counts for tests started from then on. */
export async function setProctorMode(formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const mode = String(formData.get("mode") ?? "");
  if (mode !== "watch" && mode !== "enforce") throw new Error("Invalid choice.");
  const { threshold } = await proctorConfig();
  await audit(actor.id, mode === "enforce" ? "PROCTOR_STOPPING_ON" : "PROCTOR_STOPPING_OFF", "ProctorConfig", "lms");
  await setProctorConfig({ mode, threshold }, actor.email);
  revalidatePath("/admin/proctoring");
}

/**
 * HR's decision on a test proctoring stopped: a fresh attempt, or the answers given before the stop are marked
 * after all. Only once, and not by an Admin on their own test (a Super Admin may, and it is in the history).
 */
export async function decideStoppedTest(formData: FormData) {
  const actor = await requireRole(UserRole.ADMIN);
  const sessionId = String(formData.get("sessionId") ?? "");
  const decision = String(formData.get("decision") ?? "");
  if (decision !== "retake" && decision !== "accept") throw new Error("Invalid decision.");
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new Error("Invalid sitting.");
  const { session } = await sessionDetail(sessionId);
  // The phone may never have told LMS that the test was stopped.
  await settleStopped([session.test_id]);
  const attempt = await db.assessmentAttempt.findFirst({
    where: { id: session.test_id, ...stoppedAndWaiting },
    select: { id: true, employeeId: true, enrollmentId: true, assessment: { select: { courseId: true, kind: true } }, employee: { select: { employeeCode: true, name: true } } },
  });
  if (attempt) {
    if (actor.employeeId === attempt.employeeId && !hasRole(actor, UserRole.SUPER_ADMIN)) throw new Error("Your own test has to be decided by another administrator.");
    const { courseId, kind } = attempt.assessment;
    const about = { courseId, employeeCode: attempt.employee.employeeCode, name: attempt.employee.name, reason: session.end_reason };
    if (decision === "accept") {
      const outcome = await submitAttempt(attempt.id, attempt.employeeId, {}, new Date(), true);
      if (outcome && outcome !== "stopped") await audit(actor.id, "STOPPED_TEST_ACCEPTED", "AssessmentAttempt", attempt.id, { ...about, scorePercent: outcome.scorePercent });
    } else {
      const { count } = await db.assessmentAttempt.updateMany({ where: { id: attempt.id, ...stoppedAndWaiting }, data: { submittedAt: new Date() } });
      if (count) {
        // A final gives one attempt, so another has to be granted; a module quiz can simply be started again.
        if (kind === AssessmentKind.FINAL && attempt.enrollmentId) await grantFinalAttempt(attempt.enrollmentId);
        await audit(actor.id, "STOPPED_TEST_RETAKE", "AssessmentAttempt", attempt.id, about);
      }
    }
    revalidatePath(`/learn/courses/${courseId}`);
    revalidatePath(`/admin/courses/${courseId}`);
    revalidatePath(`/admin/courses/${courseId}/final`);
  }
  revalidatePath("/admin/proctoring");
  revalidatePath(`/admin/proctoring/${sessionId}`);
}
