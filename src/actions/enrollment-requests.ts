"use server";

import { CourseStatus, EnrollmentRequestStatus, UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { isSmtpConfigured, transport } from "@/lib/course-notifications";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { requestDeclinedMessage } from "@/lib/enrollment-request-email";
import { queueEnrollmentEmails } from "@/lib/roster-enrolment";
import { requireRole, requireUser } from "@/lib/session";
import { clearPreviewsForEnrolment } from "@/lib/teacher-preview";

type ActionState = { message?: string };

const requestSchema = z.object({
  courseId: z.string().min(1),
  reason: z.string().trim().max(500).optional().transform((value) => value || null),
});

/**
 * An employee joins a course from "Request a course". No approval (Dr Bhoon, 2027-01-02: "There is no need for
 * approval. It should be auto approved"): they are enrolled at once and get the course's usual enrolment e-mail.
 * The request row is kept, marked approved with no approver, so Admin -> Enrolment requests still shows who joined.
 */
export async function requestEnrollment(_: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireUser();
  if (!user.employeeId || !user.employee) return { message: "Your sign-in is not linked to an employee record, so you cannot join a course." };
  const parsed = requestSchema.safeParse({ courseId: formData.get("courseId"), reason: formData.get("reason") ?? undefined });
  if (!parsed.success) return { message: "The reason can be up to 500 characters." };
  const { courseId, reason } = parsed.data;
  const employeeId = user.employeeId;

  const course = await db.course.findUnique({ where: { id: courseId }, select: { id: true, title: true, durationMinutes: true, status: true, isActive: true } });
  if (!course || course.status !== CourseStatus.PUBLISHED || !course.isActive) return { message: "This course is not open for enrolment." };
  const enrolled = await db.enrollment.findFirst({ where: { courseId, employeeId, isTeacherPreview: false }, select: { id: true } });
  if (enrolled) return { message: `You are already enrolled on ${course.title}.` };

  await db.$transaction(async (tx) => {
    await clearPreviewsForEnrolment(courseId, [employeeId], tx);
    await tx.enrollment.create({ data: { courseId, employeeId } });
    const decided = { status: EnrollmentRequestStatus.APPROVED, decidedAt: new Date(), decidedById: null, declineNote: null };
    await tx.enrollmentRequest.upsert({
      where: { employeeId_courseId: { employeeId, courseId } },
      create: { employeeId, courseId, reason, ...decided },
      update: { reason, requestedAt: new Date(), ...decided },
    });
  });
  await audit(user.id, "ENROLMENT_SELF_JOINED", "Course", courseId, {
    learners: [{ name: user.employee.name, employeeCode: user.employee.employeeCode }], reason,
  });
  queueEnrollmentEmails([{ id: employeeId, name: user.employee.name, email: user.employee.email }], course);
  revalidatePath("/learn/request");
  revalidatePath("/learn/courses");
  revalidatePath("/admin/enrolment-requests");
  revalidatePath(`/admin/courses/${courseId}`);
  return { message: `You are enrolled on ${course.title}. It is in My courses.` };
}

/** The employee takes back a request nobody has decided yet. */
export async function withdrawEnrollmentRequest(formData: FormData) {
  const user = await requireUser();
  if (!user.employeeId) return;
  const requestId = String(formData.get("requestId") ?? "");
  await db.enrollmentRequest.deleteMany({ where: { id: requestId, employeeId: user.employeeId, status: EnrollmentRequestStatus.PENDING } });
  revalidatePath("/learn/request");
  revalidatePath("/admin/enrolment-requests");
}

/**
 * Approve requests: each employee is enrolled (a teacher testing the course becomes a real learner) and gets the
 * course's usual enrolment e-mail. A course that has since been unpublished or made inactive is left pending.
 */
export async function approveEnrollmentRequests(_: ActionState, formData: FormData): Promise<ActionState> {
  const actor = await requireRole(UserRole.ADMIN);
  const ids = [...new Set(formData.getAll("requestId").map(String).filter(Boolean))];
  if (!ids.length) return { message: "Choose at least one request." };
  const requests = await db.enrollmentRequest.findMany({
    where: { id: { in: ids }, status: EnrollmentRequestStatus.PENDING },
    include: { employee: { select: { id: true, name: true, email: true, employeeCode: true, status: true } }, course: { select: { id: true, title: true, durationMinutes: true, status: true, isActive: true } } },
  });

  const approved: typeof requests = [];
  const skipped: string[] = [];
  for (const request of requests) {
    if (request.course.status !== CourseStatus.PUBLISHED || !request.course.isActive) { skipped.push(`${request.employee.name} (${request.course.title} is not open for enrolment)`); continue; }
    if (request.employee.status !== "ACTIVE") { skipped.push(`${request.employee.name} (no longer an active employee)`); continue; }
    await db.$transaction(async (tx) => {
      const already = await tx.enrollment.findFirst({ where: { courseId: request.courseId, employeeId: request.employeeId, isTeacherPreview: false }, select: { id: true } });
      if (!already) {
        await clearPreviewsForEnrolment(request.courseId, [request.employeeId], tx);
        await tx.enrollment.create({ data: { courseId: request.courseId, employeeId: request.employeeId } });
      }
      await tx.enrollmentRequest.update({ where: { id: request.id }, data: { status: EnrollmentRequestStatus.APPROVED, decidedAt: new Date(), decidedById: actor.id } });
    });
    queueEnrollmentEmails([request.employee], request.course);
    approved.push(request);
  }

  if (approved.length) {
    await audit(actor.id, "ENROLMENT_REQUESTS_APPROVED", "EnrollmentRequest", undefined, {
      learners: approved.map((request) => ({ name: request.employee.name, employeeCode: request.employee.employeeCode, course: request.course.title })),
    });
  }
  revalidatePath("/admin/enrolment-requests");
  revalidatePath("/learn/request");
  revalidatePath("/learn/courses");
  for (const courseId of new Set(approved.map((request) => request.courseId))) revalidatePath(`/admin/courses/${courseId}`);
  const missing = ids.length - requests.length;
  return {
    message: `${approved.length} request${approved.length === 1 ? "" : "s"} approved and enrolled.`
      + (skipped.length ? ` Left waiting: ${skipped.join("; ")}.` : "")
      + (missing ? ` ${missing} had already been decided or withdrawn.` : ""),
  };
}

/** Decline one request, with an optional note that goes to the employee by e-mail. */
export async function declineEnrollmentRequest(_: ActionState, formData: FormData): Promise<ActionState> {
  const actor = await requireRole(UserRole.ADMIN);
  const requestId = String(formData.get("requestId") ?? "");
  const note = String(formData.get("note") ?? "").trim().slice(0, 500) || null;
  const request = await db.enrollmentRequest.findFirst({
    where: { id: requestId, status: EnrollmentRequestStatus.PENDING },
    include: { employee: { select: { name: true, email: true, employeeCode: true } }, course: { select: { title: true } } },
  });
  if (!request) return { message: "This request has already been decided or withdrawn." };
  await db.enrollmentRequest.update({ where: { id: request.id }, data: { status: EnrollmentRequestStatus.DECLINED, decidedAt: new Date(), decidedById: actor.id, declineNote: note } });
  await audit(actor.id, "ENROLMENT_REQUEST_DECLINED", "Course", request.courseId, {
    learners: [{ name: request.employee.name, employeeCode: request.employee.employeeCode }], note,
  });
  after(async () => {
    if (!isSmtpConfigured()) return;
    const message = requestDeclinedMessage({ employeeName: request.employee.name, courseTitle: request.course.title, note }, env.APP_URL);
    try {
      await transport().sendMail({ from: env.SMTP_FROM, to: request.employee.email, ...message });
    } catch (caught) {
      console.error(`[enrolment-request] could not e-mail ${request.employee.email}:`, caught instanceof Error ? caught.message : caught);
    }
  });
  revalidatePath("/admin/enrolment-requests");
  revalidatePath("/learn/request");
  return { message: `Declined ${request.employee.name}'s request for ${request.course.title}${note ? " with your note" : ""}. They have been told by e-mail.` };
}
