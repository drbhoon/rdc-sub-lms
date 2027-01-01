import "server-only";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { kaushalStanding } from "@/lib/kaushal-attempts";
import { canSupervise, drawSupervisors, type SupervisorCandidate } from "@/lib/kaushal-supervision";
import { learnersOnly } from "@/lib/teacher-preview";

/** A list longer than this is narrowed with the search box. */
export const LEARNER_LIMIT = 300;

export type ScheduleLearner = {
  enrollmentId: string;
  name: string;
  code: string;
  location: string | null;
  /** May be scheduled now. */
  ready: boolean;
  /** Where they stand, in a few words. */
  note: string;
};

type Enrolled = { id: string; courseId: string; employeeId: string; employee: { name: string; employeeCode: string; locationPlant: string | null } };

/** Whether a learner can be scheduled, and why not if they cannot. */
export async function scheduleStanding(enrollment: Enrolled): Promise<ScheduleLearner> {
  const base = {
    enrollmentId: enrollment.id, name: enrollment.employee.name, code: enrollment.employee.employeeCode, location: enrollment.employee.locationPlant,
  };
  const standing = await kaushalStanding(enrollment.employeeId, enrollment.courseId);
  if (!standing) return { ...base, ready: false, note: "Course is not published" };
  if (standing.passed) return { ...base, ready: false, note: "Already passed" };
  if (standing.released && standing.sitting) return { ...base, ready: false, note: `Taking it now (started by ${standing.sitting.supervisor.name})` };
  if (standing.locked.length) return { ...base, ready: false, note: "Course module not finished" };
  const sitting = standing.sitting;
  const booked = sitting && (sitting.state === "upcoming" || sitting.state === "waiting")
    ? `Scheduled ${formatIst(sitting.opensAt)} with ${sitting.supervisor.name}` : "";
  if (standing.inProgress) return { ...base, ready: true, note: booked || "Part done: schedule a sitting to finish it" };
  if (standing.eligible) return { ...base, ready: true, note: booked || (standing.attempts.length ? "Ready for a retest" : "Ready") };
  if (standing.usedUp) return { ...base, ready: false, note: "Attempt used (allow a retest on Kaushal results)" };
  if (!standing.bankSize) return { ...base, ready: false, note: "The Set A question bank is empty" };
  return { ...base, ready: false, note: "Set B is being scored" };
}

export async function loadScheduleLearners(courseId: string, search: string): Promise<{ learners: ScheduleLearner[]; more: boolean }> {
  const enrollments = await db.enrollment.findMany({
    where: {
      courseId,
      ...learnersOnly,
      employee: {
        archivedAt: null,
        ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" as const } }, { employeeCode: { contains: search, mode: "insensitive" as const } }] } : {}),
      },
    },
    select: { id: true, courseId: true, employeeId: true, employee: { select: { name: true, employeeCode: true, locationPlant: true } } },
    orderBy: { employee: { name: "asc" } },
    take: LEARNER_LIMIT + 1,
  });
  const shown = enrollments.slice(0, LEARNER_LIMIT);
  const learners: ScheduleLearner[] = [];
  // A few at a time: each learner's standing is several queries, and the pool is small.
  for (let i = 0; i < shown.length; i += 4) learners.push(...await Promise.all(shown.slice(i, i + 4).map(scheduleStanding)));
  // Those who can be scheduled first; names stay in order within each group.
  learners.sort((a, b) => Number(b.ready) - Number(a.ready));
  return { learners, more: enrollments.length > LEARNER_LIMIT };
}

const PERSON = { id: true, name: true, designation: true, locationPlant: true } as const;

/** Everyone currently employed whose designation could make them a supervising manager. */
function managers() {
  return db.employee.findMany({
    where: {
      status: "ACTIVE",
      archivedAt: null,
      OR: [{ designation: { contains: "manager", mode: "insensitive" } }, { designation: { contains: "head", mode: "insensitive" } }],
    },
    select: PERSON,
  });
}

export async function offerThree(learners: { id: string; locationPlant: string | null }[]): Promise<SupervisorCandidate[]> {
  return drawSupervisors(await managers(), learners).map((m) => ({ id: m.id, name: m.name, designation: m.designation, location: m.locationPlant ?? "" }));
}

/** The chosen supervisor, checked again when the sitting is saved. */
export async function eligibleSupervisor(supervisorId: string, learners: { id: string; locationPlant: string | null }[]) {
  const person = await db.employee.findFirst({ where: { id: supervisorId, status: "ACTIVE", archivedAt: null }, select: { ...PERSON, email: true } });
  return person && canSupervise(person, learners) ? person : null;
}
