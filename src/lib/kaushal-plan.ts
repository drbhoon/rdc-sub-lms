/**
 * What the Kaushal automation does for one member on one day (Dr Bhoon, 2027-01-01). Pure, so it can be tested and
 * shown to him as a preview before anything is switched on.
 *
 *  - Everyone in Kaushal is on at least one course in which they are not Green. With none, they are put on their first
 *    function (their own function if not Green, else the lowest colour) and e-mailed the choice of adding the others.
 *  - A test used up, not Green, 30 days after it ended: a new attempt opens on the same course. Green is never retaken.
 *  - Nothing else: no human step but a Super Admin's add or remove.
 */
import { FUNCTIONS, type Colour, type KaushalFunction } from "./kaushal-scheme";

export const RETAKE_AFTER_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export type FunctionEnrolment = {
  enrollmentId: string;
  courseId: string;
  attemptsUsed: number;
  attemptsAllowed: number;
  /** An attempt started and not yet closed. */
  inProgress: boolean;
  /** Set B handed in and still being scored. */
  scoring: boolean;
  /** When the last attempt ended (handed in, closed, or stopped by the proctor). */
  lastFinishedAt: Date | null;
};

export type PlanInput = {
  required: KaushalFunction[];
  colours: Record<KaushalFunction, Colour>;
  first: KaushalFunction | null;
  enrolments: Partial<Record<KaushalFunction, FunctionEnrolment>>;
  /** The Kaushal course of each function, or null when none is published. */
  courses: Partial<Record<KaushalFunction, string | null>>;
  now: Date;
};

export type Plan = {
  /** Functions still to turn Green. */
  open: KaushalFunction[];
  /** Put them on this function's course today. */
  enrol: KaushalFunction | null;
  /** Open a new attempt on these enrolments today. */
  retakes: { fn: KaushalFunction; enrollmentId: string }[];
  /** Courses they may add themselves (not Green, published, not enrolled, not the one enrolled today). */
  offer: KaushalFunction[];
  /** Used up, not Green, waiting for the 30 days: when the next attempt opens. */
  retakeOn: Partial<Record<KaushalFunction, Date>>;
};

export function planFor(input: PlanInput): Plan {
  const open = input.required.filter((fn) => input.colours[fn] !== "GREEN");
  const plan: Plan = { open, enrol: null, retakes: [], offer: [], retakeOn: {} };
  if (!open.length) return plan;

  const onOne = open.some((fn) => input.enrolments[fn]);
  if (!onOne) {
    const order = [...(input.first && open.includes(input.first) ? [input.first] : []), ...FUNCTIONS.filter((fn) => open.includes(fn) && fn !== input.first)];
    plan.enrol = order.find((fn) => input.courses[fn]) ?? null;
  }

  for (const fn of open) {
    const enrolment = input.enrolments[fn];
    if (!enrolment) continue;
    if (enrolment.attemptsUsed < enrolment.attemptsAllowed || enrolment.inProgress || enrolment.scoring || !enrolment.lastFinishedAt) continue;
    const opens = new Date(enrolment.lastFinishedAt.getTime() + RETAKE_AFTER_DAYS * DAY);
    if (opens <= input.now) plan.retakes.push({ fn, enrollmentId: enrolment.enrollmentId });
    else plan.retakeOn[fn] = opens;
  }

  plan.offer = open.filter((fn) => fn !== plan.enrol && !input.enrolments[fn] && input.courses[fn]);
  return plan;
}

/** The Monday of the week (IST) a moment falls in, as YYYY-MM-DD: the weekly mail goes once per such week. */
export function istWeek(now: Date): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const day = (ist.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

export const isIstMonday = (now: Date) => new Date(now.getTime() + 330 * 60_000).getUTCDay() === 1;
