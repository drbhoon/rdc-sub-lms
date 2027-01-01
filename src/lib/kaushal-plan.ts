/**
 * What the Kaushal automation does for one member on one day (Dr Bhoon, 2027-01-01). Pure, so it can be tested and
 * shown to him as a preview before anything is switched on.
 *
 *  - Everyone covered does all three courses (Sales trainees: Technical). A new member with no Kaushal course is
 *    e-mailed to choose one, two or all; with nothing chosen a week later, the LMS puts them on the first course in
 *    their order in which they are not Green (the backstop). That is the only automatic enrolment: after a Green,
 *    the weekly mail asks them to add the next course.
 *  - A test used up, not Green, 30 days after it ended: a new attempt opens on the same course. Green is never retaken.
 *  - Weekly mail until they are Green in everything required.
 */
import { type Colour, type KaushalFunction } from "./kaushal-scheme";

export const RETAKE_AFTER_DAYS = 30;
/** Days a new member has to choose a course before the LMS chooses one for them. */
export const CHOOSE_WITHIN_DAYS = 7;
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
  colours: Record<KaushalFunction, Colour>;
  /** The order they take the courses in (required functions only). */
  order: KaushalFunction[];
  enrolments: Partial<Record<KaushalFunction, FunctionEnrolment>>;
  /** On any Kaushal course at all, even one since turned Green. */
  everEnrolled: boolean;
  /** When the choose-your-course e-mail went; null = not yet. */
  invitedAt: Date | null;
  /** The Kaushal course of each function, or null when none is published. */
  courses: Partial<Record<KaushalFunction, string | null>>;
  now: Date;
};

export type Plan = {
  /** Functions still to turn Green. */
  open: KaushalFunction[];
  /** Send the choose-your-course e-mail today. */
  invite: boolean;
  /** The week is up with nothing chosen: put them on this function's course today. */
  enrol: KaushalFunction | null;
  /** Invited, nothing chosen yet: the day the LMS will choose, and what it will choose. */
  backstop: { on: Date; fn: KaushalFunction | null } | null;
  /** Open a new attempt on these enrolments today. */
  retakes: { fn: KaushalFunction; enrollmentId: string }[];
  /** Courses they may add themselves (not Green, published, not enrolled, not the one enrolled today), in their order. */
  offer: KaushalFunction[];
  /** Used up, not Green, waiting for the 30 days: when the next attempt opens. */
  retakeOn: Partial<Record<KaushalFunction, Date>>;
};

export function planFor(input: PlanInput): Plan {
  const open = input.order.filter((fn) => input.colours[fn] !== "GREEN");
  const plan: Plan = { open, invite: false, enrol: null, backstop: null, retakes: [], offer: [], retakeOn: {} };
  if (!open.length) return plan;

  if (!input.everEnrolled) {
    // The first course in their order that is published: a missing course does not hold them up.
    const choice = open.find((fn) => input.courses[fn]) ?? null;
    if (!input.invitedAt) plan.invite = true;
    else {
      const on = new Date(input.invitedAt.getTime() + CHOOSE_WITHIN_DAYS * DAY);
      if (on <= input.now) plan.enrol = choice;
      else plan.backstop = { on, fn: choice };
    }
    if (plan.invite) plan.backstop = { on: new Date(input.now.getTime() + CHOOSE_WITHIN_DAYS * DAY), fn: choice };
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
