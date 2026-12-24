import { describe, expect, it } from "vitest";
import { ACTIVITY_DAYS, actionLabel, activityCutoff, activityDetails, actorText, detailsSearchText, NOT_STAFF_ACTIONS, targetText } from "./activity-log";

describe("activityCutoff", () => {
  it("keeps exactly seven days", () => {
    const now = new Date("2026-12-23T10:00:00Z");
    expect(ACTIVITY_DAYS).toBe(7);
    expect(activityCutoff(now).toISOString()).toBe("2026-12-16T10:00:00.000Z");
  });
});

describe("actionLabel", () => {
  it("says an employee deletion in words", () => {
    expect(actionLabel("EMPLOYEE_DELETED")).toBe("Deleted an employee");
  });
  it("reads an action nobody wrote a label for as a sentence", () => {
    expect(actionLabel("SOMETHING_NEW_HAPPENED")).toBe("Something new happened");
  });
  it("leaves sign-ins and learners' own uploads out of the staff history", () => {
    expect(NOT_STAFF_ACTIONS).toContain("SIGNED_IN_FROM_PORTAL");
    expect(NOT_STAFF_ACTIONS).not.toContain("EMPLOYEE_DELETED");
  });
});

describe("activityDetails for a list of people", () => {
  it("names one person without repeating the count, and opens to say more", () => {
    expect(activityDetails({ count: 1, learners: [{ name: "Asha Rao", employeeCode: "E1", status: "NOT_STARTED", lessonsCompleted: 0 }] }))
      .toEqual([{ label: "learners", text: "Asha Rao (E1)", items: ["Asha Rao (E1) - status: not started, lessons completed: 0"] }]);
  });
  it("shows three names and keeps every name in the opened list and the search", () => {
    const learners = Array.from({ length: 5 }, (_, i) => ({ name: `P${i + 1}`, employeeCode: `E${i + 1}` }));
    const details = activityDetails({ count: 5, learners });
    expect(details).toHaveLength(1);
    expect(details[0].label).toBe("learners (5)");
    expect(details[0].text).toBe("P1 (E1), P2 (E2), P3 (E3) and 2 more");
    expect(details[0].items).toHaveLength(5);
    expect(detailsSearchText(details)).toContain("P5 (E5)");
  });
  it("marks a teacher who was testing the course", () => {
    expect(activityDetails({ learners: [{ name: "Meera", employeeCode: "T1", teacherPreview: true }] })[0].text).toBe("Meera (T1) (Teacher)");
  });
  it("names plain lists, and leaves out empty ones", () => {
    expect(activityDetails({ courses: ["Safety", "Quality"], removed: [] })).toEqual([{ label: "courses (2)", text: "Safety, Quality" }]);
  });
});

describe("actorText", () => {
  it("names the person with their e-mail", () => {
    expect(actorText({ actorUserId: "u1", actorName: "Asha Rao", actorEmail: "asha@rdc.in" })).toEqual({ name: "Asha Rao", email: "asha@rdc.in" });
  });
  it("falls back to the e-mail when there is no employee name", () => {
    expect(actorText({ actorUserId: "u1", actorName: null, actorEmail: "root@rdc.in" })).toEqual({ name: "root@rdc.in", email: null });
  });
  it("says so when the system did it", () => {
    expect(actorText({ actorUserId: null, actorName: null, actorEmail: null }).name).toBe("The system (automatic)");
  });
  it("says so when the person's account has since been removed", () => {
    expect(actorText({ actorUserId: "gone", actorName: null, actorEmail: null }).name).toContain("removed");
  });
});

describe("targetText", () => {
  it("uses the label written at the time", () => {
    expect(targetText({ entityLabel: "Ravi Kumar (E1042)", metadata: null })).toBe("Ravi Kumar (E1042)");
  });
  it("names a deleted employee from what was saved with the entry", () => {
    expect(targetText({ entityLabel: null, metadata: { employeeCode: "E1042", name: "Ravi Kumar", email: "ravi@rdc.in" } })).toBe("Ravi Kumar (E1042)");
  });
  it("says nothing when nothing is known", () => {
    expect(targetText({ entityLabel: null, metadata: { count: 3 } })).toBeNull();
  });
});

describe("activityDetails", () => {
  it("lists plain values and counts what cannot be named", () => {
    expect(activityDetails({ count: 4, pairs: [{}, {}, {}], reason: "left the company", opened: true, name: "not repeated" })).toEqual([
      { label: "count", text: "4" }, { label: "pairs", text: "3" }, { label: "reason", text: "left the company" }, { label: "opened", text: "yes" },
    ]);
  });
  it("shows a course by name and never a bare id", () => {
    expect(activityDetails({ courseId: "c1", classroomId: "gone", lessonId: "l1", score: 80 }, new Map([["c1", "RFTDP"]]))).toEqual([{ label: "course", text: "RFTDP" }, { label: "score", text: "80" }]);
  });
  it("is empty for nothing", () => {
    expect(activityDetails(null)).toEqual([]);
  });
  it("cuts a very long note", () => {
    expect(activityDetails({ note: "x".repeat(500) })[0].text.length).toBeLessThanOrEqual(220);
  });
});
