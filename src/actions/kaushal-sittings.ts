"use server";

import { UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import { isSmtpConfigured, transport } from "@/lib/course-notifications";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { formatIst, parseIstLocal } from "@/lib/ist";
import { KAUSHAL_NAME, isKaushalType } from "@/lib/kaushal-rules";
import { eligibleSupervisor, offerThree, scheduleStanding } from "@/lib/kaushal-scheduling";
import { cancelledSittingMail, learnerSittingMail, supervisorSittingMail, type Message } from "@/lib/kaushal-sitting-mail";
import { finishedAttempts } from "@/lib/kaushal-sittings";
import { sittingState, type SupervisorCandidate } from "@/lib/kaushal-supervision";
import { requireRole, requireUser } from "@/lib/session";
import { learnersOnly } from "@/lib/teacher-preview";

type ActionState = { message?: string; ok?: boolean };

const MAX_AT_ONCE = 50;

function refresh(courseId: string) {
  revalidatePath("/admin/kaushal-sittings");
  revalidatePath("/learn/supervise");
  revalidatePath(`/learn/courses/${courseId}`);
  revalidatePath(`/learn/courses/${courseId}/kaushal`);
}

const link = (path: string) => `${env.APP_URL.replace(/\/$/, "")}${path}`;

/** After the answer has gone back to the admin. One failure does not stop the rest; it is logged. */
function sendLater(mails: { to: string; message: Message }[]) {
  if (!mails.length || !isSmtpConfigured()) return;
  after(async () => {
    const mailer = transport();
    for (const { to, message } of mails) {
      try {
        await mailer.sendMail({ from: env.SMTP_FROM, to, ...message });
      } catch (error) {
        console.error(`Kaushal sitting e-mail to ${to} failed:`, error instanceof Error ? error.message : error);
      }
    }
  });
}

function loadPicked(courseId: string, enrollmentIds: string[]) {
  return db.enrollment.findMany({
    where: { id: { in: enrollmentIds }, courseId, ...learnersOnly },
    select: {
      id: true, courseId: true, employeeId: true,
      employee: { select: { id: true, name: true, employeeCode: true, email: true, locationPlant: true } },
    },
  });
}

const ids = (values: unknown) => [...new Set(Array.isArray(values) ? values.filter((v): v is string => typeof v === "string") : [])];

/** Three managers at random, from locations none of the chosen learners is at. */
export async function offerSupervisors(courseId: string, enrollmentIds: string[]): Promise<ActionState & { choices?: SupervisorCandidate[] }> {
  await requireRole(UserRole.ADMIN);
  const picked = ids(enrollmentIds);
  if (!picked.length) return { message: "Tick at least one learner first." };
  const enrollments = await loadPicked(courseId, picked);
  const choices = await offerThree(enrollments.map((e) => ({ id: e.employee.id, locationPlant: e.employee.locationPlant })));
  if (!choices.length) return { message: "No manager at another location was found. Check designations and locations in the employee records." };
  const unplaced = enrollments.filter((e) => !e.employee.locationPlant).map((e) => e.employee.name);
  return {
    ok: true, choices,
    message: unplaced.length ? `No location is on record for ${unplaced.join(", ")}, so "a different location" could not be checked for them.` : undefined,
  };
}

/** Cancel sittings that are not finished. `ahead` is those that were still to come, whose people need telling. */
async function cancelSittings(where: { id?: string; enrollmentId?: { in: string[] } }, now = new Date()) {
  const rows = await db.kaushalSitting.findMany({
    where: { ...where, cancelledAt: null },
    include: {
      supervisor: { select: { id: true, name: true, email: true } },
      enrollment: { select: { courseId: true, course: { select: { kaushalType: true } }, employee: { select: { name: true, email: true } } } },
    },
  });
  const finished = await finishedAttempts(rows.map((row) => row.attemptId));
  const open = rows.filter((row) => !(row.attemptId && finished.has(row.attemptId)));
  await db.kaushalSitting.updateMany({ where: { id: { in: open.map((row) => row.id) } }, data: { cancelledAt: now } });
  return {
    cancelled: open,
    ahead: open.filter((row) => ["upcoming", "waiting"].includes(sittingState({ ...row, finished: false }, now))),
  };
}

const certificationOf = (type: string | null) => (isKaushalType(type) ? KAUSHAL_NAME[type] : "Kaushal");

export async function scheduleSittings(input: {
  courseId: string; enrollmentIds: string[]; supervisorId: string; opensAt: string; closesAt: string; venue: string; offered?: string[];
}): Promise<ActionState> {
  const actor = await requireRole(UserRole.ADMIN);
  const courseId = String(input.courseId ?? "");
  const course = await db.course.findUnique({ where: { id: courseId }, select: { kaushalType: true } });
  if (!course || !isKaushalType(course.kaushalType)) return { message: "Choose a Kaushal course." };
  const picked = ids(input.enrollmentIds);
  if (!picked.length) return { message: "Tick at least one learner." };
  if (picked.length > MAX_AT_ONCE) return { message: `Schedule at most ${MAX_AT_ONCE} learners with one supervisor at a time.` };

  const opensAt = parseIstLocal(input.opensAt);
  const closesAt = parseIstLocal(input.closesAt);
  if (!opensAt) return { message: "Enter the date and time the sitting starts." };
  if (!closesAt) return { message: "Enter the date and time the sitting ends." };
  if (closesAt <= opensAt) return { message: "The sitting must end after it starts." };
  if (closesAt <= new Date()) return { message: "That time has already passed." };
  const venue = String(input.venue ?? "").trim().slice(0, 200) || null;

  const enrollments = await loadPicked(courseId, picked);
  if (enrollments.length !== picked.length) return { message: "One of those learners is not on this course." };
  for (const enrollment of enrollments) {
    const standing = await scheduleStanding(enrollment);
    if (!standing.ready) return { message: `${standing.name} cannot be scheduled: ${standing.note}.` };
  }
  const supervisor = await eligibleSupervisor(String(input.supervisorId ?? ""), enrollments.map((e) => ({ id: e.employee.id, locationPlant: e.employee.locationPlant })));
  if (!supervisor) return { message: "Choose one of the managers offered. They must be current and at a different location from the learners." };

  // The supervisor has to be able to sign in: most employees already have an account.
  const account = await db.user.findFirst({ where: { OR: [{ employeeId: supervisor.id }, { email: supervisor.email }] }, select: { id: true, employeeId: true } });
  if (!account) {
    await db.user.create({ data: { email: supervisor.email, employeeId: supervisor.id, roles: { create: [{ role: UserRole.LEARNER }] } } });
  } else if (!account.employeeId) {
    await db.user.update({ where: { id: account.id }, data: { employeeId: supervisor.id } });
  }

  const replaced = await cancelSittings({ enrollmentId: { in: picked } });
  await db.kaushalSitting.createMany({
    data: enrollments.map((e) => ({ enrollmentId: e.id, supervisorId: supervisor.id, opensAt, closesAt, venue, createdById: actor.id })),
  });
  await audit(actor.id, "KAUSHAL_SITTING_SCHEDULED", "Course", courseId, {
    learners: enrollments.map((e) => e.employee.employeeCode), supervisorId: supervisor.id, supervisor: supervisor.name,
    offered: ids(input.offered), opensAt: opensAt.toISOString(), closesAt: closesAt.toISOString(), venue,
  });

  const certification = certificationOf(course.kaushalType);
  const details = { certification, opensAt, closesAt, venue, supervisor: { name: supervisor.name, designation: supervisor.designation, location: supervisor.locationPlant ?? "" } };
  sendLater([
    ...enrollments.map((e) => ({ to: e.employee.email, message: learnerSittingMail(details, e.employee.name, link(`/learn/courses/${courseId}/kaushal`)) })),
    { to: supervisor.email, message: supervisorSittingMail(details, enrollments.map((e) => ({ name: e.employee.name, code: e.employee.employeeCode, location: e.employee.locationPlant })), link("/learn/supervise")) },
    // A supervisor who is replaced is told, so nobody turns up for nothing.
    ...replaced.ahead.filter((row) => row.supervisorId !== supervisor.id).map((row) => ({
      to: row.supervisor.email,
      message: cancelledSittingMail({ certification, opensAt: row.opensAt }, row.supervisor.name, row.enrollment.employee.name),
    })),
  ]);
  refresh(courseId);
  return {
    ok: true,
    message: `${enrollments.length} learner${enrollments.length === 1 ? "" : "s"} scheduled for ${formatIst(opensAt)}, supervised by ${supervisor.name}.${isSmtpConfigured() ? " E-mails are on their way." : " E-mail is not configured, so nobody was e-mailed."}`,
  };
}

export async function cancelKaushalSitting(formData: FormData): Promise<void> {
  const actor = await requireRole(UserRole.ADMIN);
  const { cancelled, ahead } = await cancelSittings({ id: String(formData.get("sittingId") ?? "") });
  const row = cancelled[0];
  if (!row) return;
  await audit(actor.id, "KAUSHAL_SITTING_CANCELLED", "KaushalSitting", row.id, { learner: row.enrollment.employee.name, supervisor: row.supervisor.name });
  const certification = certificationOf(row.enrollment.course.kaushalType);
  sendLater(ahead.flatMap((sitting) => [
    { to: sitting.enrollment.employee.email, message: cancelledSittingMail({ certification, opensAt: sitting.opensAt }, sitting.enrollment.employee.name, null) },
    { to: sitting.supervisor.email, message: cancelledSittingMail({ certification, opensAt: sitting.opensAt }, sitting.supervisor.name, sitting.enrollment.employee.name) },
  ]));
  refresh(row.enrollment.courseId);
}

/** The supervising manager, signed in as themselves, starts a learner's test. Nobody else can, administrators included. */
export async function releaseKaushalSitting(formData: FormData): Promise<void> {
  const user = await requireUser();
  if (user.viewingAs || !user.employeeId) return;
  const sitting = await db.kaushalSitting.findFirst({
    where: { id: String(formData.get("sittingId") ?? ""), supervisorId: user.employeeId },
    include: { enrollment: { select: { courseId: true, employee: { select: { name: true, employeeCode: true } } } } },
  });
  if (!sitting) return;
  const finished = await finishedAttempts([sitting.attemptId]);
  if (sittingState({ ...sitting, finished: Boolean(sitting.attemptId && finished.has(sitting.attemptId)) }) !== "waiting") return;
  const released = await db.kaushalSitting.updateMany({ where: { id: sitting.id, releasedAt: null, cancelledAt: null }, data: { releasedAt: new Date() } });
  if (!released.count) return;
  await audit(user.id, "KAUSHAL_SITTING_RELEASED", "KaushalSitting", sitting.id, { learner: sitting.enrollment.employee.name, employeeCode: sitting.enrollment.employee.employeeCode });
  refresh(sitting.enrollment.courseId);
}
