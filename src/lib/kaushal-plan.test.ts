import { describe, expect, it } from "vitest";
import { enrolledMessage, inviteMessage, weeklyMessage } from "./kaushal-mail";
import { isIstMonday, istWeek, planFor, type FunctionEnrolment, type PlanInput } from "./kaushal-plan";

const d = (iso: string) => new Date(iso);
const now = d("2027-02-01T03:00:00Z");
const all = ["batching", "materials", "technical"] as const;
const courses = { batching: "cB", materials: "cM", technical: "cT" };
const enrolment = (over: Partial<FunctionEnrolment> = {}): FunctionEnrolment => ({
  enrollmentId: "e1", courseId: "cB", attemptsUsed: 0, attemptsAllowed: 1, inProgress: false, scoring: false, lastFinishedAt: null, ...over,
});
const input = (over: Partial<PlanInput>): PlanInput => ({
  order: ["batching", "materials", "technical"], colours: { batching: "RED", materials: "RED", technical: "RED" },
  enrolments: {}, everEnrolled: true, invitedAt: null, courses, now, ...over,
});
const newcomer = (over: Partial<PlanInput> = {}) => input({ everEnrolled: false, ...over });

describe("planFor", () => {
  it("a new member is first invited to choose, with the LMS's choice a week on", () => {
    const plan = planFor(newcomer());
    expect(plan.invite).toBe(true);
    expect(plan.enrol).toBeNull();
    expect(plan.backstop).toEqual({ on: d("2027-02-08T03:00:00Z"), fn: "batching" });
    expect(plan.offer).toEqual(["batching", "materials", "technical"]);
  });
  it("invited under a week ago: wait", () => {
    const plan = planFor(newcomer({ invitedAt: d("2027-01-28T03:00:00Z") }));
    expect(plan).toMatchObject({ invite: false, enrol: null, backstop: { on: d("2027-02-04T03:00:00Z"), fn: "batching" } });
  });
  it("a week with nothing chosen: the first course in their order in which they are not Green", () => {
    expect(planFor(newcomer({ invitedAt: d("2027-01-25T03:00:00Z") })).enrol).toBe("batching");
    expect(planFor(newcomer({ invitedAt: d("2027-01-25T03:00:00Z"), colours: { batching: "GREEN", materials: "RED", technical: "RED" } })).enrol).toBe("materials");
    expect(planFor(newcomer({ invitedAt: d("2027-01-25T03:00:00Z"), order: ["batching", "technical", "materials"], colours: { batching: "GREEN", materials: "RED", technical: "RED" } })).enrol).toBe("technical");
  });
  it("skips a course that is not published", () => {
    expect(planFor(newcomer({ invitedAt: d("2027-01-25T03:00:00Z"), courses: { batching: null, materials: "cM", technical: "cT" } })).enrol).toBe("materials");
  });
  it("someone who has been on a course is never enrolled by the LMS again: after a Green they are reminded to add one", () => {
    const plan = planFor(input({ colours: { batching: "GREEN", materials: "YELLOW", technical: "RED" }, enrolments: { batching: enrolment() } }));
    expect(plan).toMatchObject({ invite: false, enrol: null, backstop: null });
    expect(plan.offer).toEqual(["materials", "technical"]);
  });
  it("all Green: nothing", () => {
    const plan = planFor(newcomer({ colours: { batching: "GREEN", materials: "GREEN", technical: "GREEN" } }));
    expect(plan).toMatchObject({ open: [], invite: false, enrol: null, retakes: [], offer: [] });
  });
  it("Sales trainee: Technical only", () => {
    const plan = planFor(newcomer({ order: ["technical"], invitedAt: d("2027-01-01T00:00:00Z") }));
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
    expect(message.text).toContain("https://hr.rdcc.ai/lms/learn/kaushal/add/materials");
  });
  it("invitation: choose one, two or all, with the LMS's choice and date", () => {
    const message = inviteMessage({ name: "Ravi", offer: ["batching", "materials", "technical"], backstop: { fn: "batching", date: "08 Feb 2027" } }, "https://hr.rdcc.ai/lms");
    expect(message.subject).toBe("Kaushal: choose your course");
    expect(message.text).toContain("one, two or all of them");
    expect(message.text).toContain("If you have not chosen by 08 Feb 2027, you will be enrolled in Kaushal Batching.");
  });
  it("LMS-chosen enrolment says why", () => {
    const message = enrolledMessage({ name: "Ravi", enrolled: { fn: "batching", courseId: "cB" }, offer: [], chosenByLms: true }, "https://hr.rdcc.ai/lms");
    expect(message.text).toContain("You did not choose a Kaushal course within a week");
  });
  it("weekly mail asks to add one when nothing is in hand", () => {
    const message = weeklyMessage({
      name: "Ravi", colours: { batching: "GREEN", materials: "RED", technical: "RED" }, required: [...all], score: 2.3,
      target: { text: "Green in all three", met: false }, toFinish: [], retakeOn: [], offer: ["materials", "technical"],
    }, "https://hr.rdcc.ai/lms");
    expect(message.text).toContain("Add at least one now: Kaushal Materials and Kaushal Technical");
  });
  it("every e-mail that offers courses has an Add link per course, and one for all, that adds after sign-in", () => {
    const weekly = weeklyMessage({
      name: "Ravi", colours: { batching: "GREEN", materials: "RED", technical: "RED" }, required: [...all], score: 2.3,
      target: { text: "Green in all three", met: false }, toFinish: [], retakeOn: [], offer: ["materials", "technical"],
    }, "https://hr.rdcc.ai/lms");
    const invite = inviteMessage({ name: "Ravi", offer: ["batching", "materials", "technical"], backstop: { fn: "batching", date: "08 Feb 2027" } }, "https://hr.rdcc.ai/lms");
    const enrolled = enrolledMessage({ name: "Ravi", enrolled: { fn: "batching", courseId: "cB" }, offer: ["technical"] }, "https://hr.rdcc.ai/lms/");
    for (const message of [weekly, invite]) {
      expect(message.text).toContain("it is added as soon as you sign in");
      expect(message.html).toContain('href="https://hr.rdcc.ai/lms/learn/kaushal/add/all"');
    }
    expect(weekly.text).toContain("Add Kaushal Materials: https://hr.rdcc.ai/lms/learn/kaushal/add/materials");
    expect(weekly.html).toContain('<a href="https://hr.rdcc.ai/lms/learn/kaushal/add/technical">Add Kaushal Technical</a>');
    expect(invite.text).toContain("Add Kaushal Batching: https://hr.rdcc.ai/lms/learn/kaushal/add/batching");
    // One course left: its own link, no "all".
    expect(enrolled.text).toContain("Add Kaushal Technical: https://hr.rdcc.ai/lms/learn/kaushal/add/technical");
    expect(enrolled.text).not.toContain("/add/all");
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
