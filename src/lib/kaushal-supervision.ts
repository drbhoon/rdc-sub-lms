/**
 * The rules for a supervised Kaushal sitting (Dr Bhoon, 2026-12-16). No database here.
 *
 *   An administrator schedules learners for a date and a time window and picks the supervising manager from three
 *   drawn at random among managers at a different location from the learners. The test stays locked until that
 *   manager, signed in as themselves, releases it. Set A and Set B are taken in the same sitting.
 */

export const SUPERVISOR_CHOICES = 3;

/**
 * Once released, a learner has this long even if the window closes in the meantime, so that someone started near the
 * end can still get from Set A into Set B (Set A runs up to about half an hour, Set B twenty minutes).
 */
export const RELEASE_MINUTES = 90;

/** A manager by designation: "Plant Manager", "Assistant Manager - Sales", "General Manager", "Business Head". */
export function isManagerDesignation(designation: string | null | undefined): boolean {
  return /\b(manager|head)\b/i.test(designation ?? "");
}

/** "HYD - Area Office" and "HYD-Area  Office" are the same place. */
export function locationKey(location: string | null | undefined): string {
  return (location ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export type SupervisorCandidate = { id: string; name: string; designation: string; location: string };

/**
 * Up to `count` managers drawn at random from those at a location none of the learners is at. A learner is never
 * offered as a supervisor. A manager with no location on record is left out: "different" cannot be shown for them.
 */
export function drawSupervisors<T extends { id: string; designation: string | null; locationPlant: string | null }>(
  people: T[],
  learners: { id: string; locationPlant: string | null }[],
  random: () => number = Math.random,
  count = SUPERVISOR_CHOICES,
): T[] {
  const pool = people.filter((person) => canSupervise(person, learners));
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

export function canSupervise(
  person: { id: string; designation: string | null; locationPlant: string | null },
  learners: { id: string; locationPlant: string | null }[],
): boolean {
  const own = locationKey(person.locationPlant);
  return isManagerDesignation(person.designation)
    && own !== ""
    && !learners.some((learner) => learner.id === person.id || locationKey(learner.locationPlant) === own);
}

export type SittingFacts = {
  opensAt: Date;
  closesAt: Date;
  releasedAt: Date | null;
  cancelledAt: Date | null;
  /** True once the attempt taken at this sitting has been handed in. */
  finished: boolean;
};

export type SittingState =
  /** The window has not opened. */
  | "upcoming"
  /** Inside the window, waiting for the supervisor. */
  | "waiting"
  /** The supervisor has released it: the learner may take the test now. */
  | "released"
  /** The window has passed. */
  | "expired"
  | "done"
  | "cancelled";

/** Until when a released sitting stays open. */
export function openUntil(sitting: Pick<SittingFacts, "closesAt" | "releasedAt">): Date {
  const byRelease = sitting.releasedAt ? sitting.releasedAt.getTime() + RELEASE_MINUTES * 60_000 : 0;
  return new Date(Math.max(sitting.closesAt.getTime(), byRelease));
}

export function sittingState(sitting: SittingFacts, now = new Date()): SittingState {
  if (sitting.cancelledAt) return "cancelled";
  if (sitting.finished) return "done";
  if (sitting.releasedAt) return now <= openUntil(sitting) ? "released" : "expired";
  if (now < sitting.opensAt) return "upcoming";
  return now <= sitting.closesAt ? "waiting" : "expired";
}

export const SITTING_LABEL: Record<SittingState, string> = {
  upcoming: "Scheduled",
  waiting: "Waiting for supervisor",
  released: "Started by supervisor",
  expired: "Window passed",
  done: "Test handed in",
  cancelled: "Cancelled",
};
