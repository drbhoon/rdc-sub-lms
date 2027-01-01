import { describe, expect, it } from "vitest";
import { enrolledMessage, weeklyMessage } from "./kaushal-mail";
import { isIstMonday, istWeek, planFor, type FunctionEnrolment, type PlanInput } from "./kaushal-plan";

const d = (iso: string) => new Date(iso);
const now = d("2027-02-01T03:00:00Z");
const all = ["batching", "materials", "technical"] as const;
const courses = { batching: "cB", materials: "cM", technical: "cT" };
const enrolment = (over: Partial<FunctionEnrolment> = {}): FunctionEnrolment => ({
  enrollmentId: "e1", courseId: "cB", attemptsUsed: 0, attemptsAllowed: 1, inProgress: false, scoring: false, lastFinishedAt: null, ...over,
});
const input = (over: Partial<PlanInput>): PlanInput => ({
  required: [...all], colours: { batching: "RED", materials: "RED", technical: "RED" }, first: "batching", enrolments: {}, courses, now, ...over,
});

describe("planFor", () => {
  it("puts someone on no course on their first function and offers the rest", () => {
    const plan = planFor(input({ first: "technical" }));
    expect(plan.enrol).toBe("technical");
    expect(plan.offer).toEqual(["batching", "materials"]);
  });
  it("does nothing more for someone already on an open course", () => {
    const plan = planFor(input({ enrolments: { materials: enrolment({ courseId: "cM" }) } }));
    expect(plan.enrol).toBeNull();
    expect(plan.offer).toEqual(["batching", "technical"]);
  });
  it("a course on a Green function does not count as being on one", () => {
    const plan = planFor(input({ colours: { batching: "GREEN", materials: "YELLOW", technical: "RED" }, enrolments: { batching: enrolment() }, first: "materials" }));
    expect(plan.enrol).toBe("materials");
  });
  it("skips a function with no course published", () => {
    expect(planFor(input({ courses: { batching: null, materials: "cM", technical: "cT" } })).enrol).toBe("materials");
  });
  it("all Green: nothing", () => {
    const plan = planFor(input({ colours: { batching: "GREEN", materials: "GREEN", technical: "GREEN" } }));
    expect(plan).toMatchObject({ open: [], enrol: null, retakes: [], offer: [] });
  });
  it("Sales trainee: Technical only", () => {
    const plan = planFor(input({ required: ["technical"], first: "technical" }));
    expect(plan.enrol).toBe("technical");
    expect(plan.offer).toEqual([]);
  });
  it("opens a retake 30 days after the last test, not before", () => {
    const used = (when: string) => planFor(input({ enrolments: { batching: enrolment({ attemptsUsed: 1, lastFinishedAt: d(when) }) } }));
    expect(used("2027-01-01T03:00:00Z").retakes).toEqual([{ fn: "batching", enrollmentId: "e1" }]);
    const waiting = used("2027-01-20T03:00:00Z");
    expect(waiting.retakes).toEqual([]);
    expect(waiting.retakeOn.batching?.toISOString()).toBe("2027-02-19T03:00:00.000Z");
  });
  it("no retake while a test is open or being scored, or with attempts left", () => {
    const last = d("2026-12-01T00:00:00Z");
    expect(planFor(input({ enrolments: { batching: enrolment({ attemptsUsed: 1, lastFinishedAt: last, scoring: true }) } })).retakes).toEqual([]);
    expect(planFor(input({ enrolments: { batching: enrolment({ attemptsUsed: 1, attemptsAllowed: 2, lastFinishedAt: last }) } })).retakes).toEqual([]);
  });
  it("Green is never retaken", () => {
    const plan = planFor(input({ colours: { batching: "GREEN", materials: "RED", technical: "RED" }, enrolments: { batching: enrolment({ attemptsUsed: 1, lastFinishedAt: d("2026-01-01T00:00:00Z") }) } }));
    expect(plan.retakes).toEqual([]);
  });
});

describe("weeks", () => {
  it("Monday in India, even when it is still Sunday in UTC", () => {
    expect(isIstMonday(d("2027-01-31T19:00:00Z"))).toBe(true);
    expect(istWeek(d("2027-01-31T19:00:00Z"))).toBe("2027-02-01");
    expect(istWeek(d("2027-02-07T10:00:00Z"))).toBe("2027-02-01");
  });
});

describe("e-mails", () => {
  it("enrolment offers the others", () => {
    const message = enrolledMessage({ name: "Ravi", enrolled: { fn: "batching", courseId: "cB" }, offer: ["materials", "technical"] }, "https://hr.rdcc.ai/lms/");
    expect(message.subject).toBe("Kaushal: you are enrolled in Kaushal Batching");
    expect(message.text).toContain("one, two or all of them");
    expect(message.text).toContain("https://hr.rdcc.ai/lms/learn/kaushal");
  });
  it("weekly mail shows own score and what is left", () => {
    const message = weeklyMessage({
      name: "Ravi", colours: { batching: "GREEN", materials: "YELLOW", technical: "RED" }, required: [...all], score: 3,
      target: { text: "Kaushal score 3.5 or more, Green in two functions within a year", met: false },
      toFinish: [{ fn: "materials", courseId: "cM" }], retakeOn: [{ fn: "technical", date: "19 Feb 2027" }], offer: [],
    }, "https://hr.rdcc.ai/lms");
    expect(message.subject).toBe("Your Kaushal score this week: 3");
    expect(message.text).toContain("Batching: Green (5)");
    expect(message.text).toContain("Finish Kaushal Materials: https://hr.rdcc.ai/lms/learn/courses/cM");
    expect(message.text).toContain("Kaushal Technical: your next attempt opens on 19 Feb 2027");
  });
});
