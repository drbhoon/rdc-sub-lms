import { describe, expect, it } from "vitest";
import { ACTIVITY_DAYS, actionLabel, activityCutoff, actorText, detailsText, NOT_STAFF_ACTIONS, targetText } from "./activity-log";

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

describe("detailsText for removed learners", () => {
  it("names who was removed, not just how many", () => {
    expect(detailsText({ learners: [{ name: "Asha Rao", employeeCode: "E1", status: "COMPLETED" }] })).toBe("learners: Asha Rao (E1)");
  });
  it("counts a long list after the first five", () => {
    const learners = Array.from({ length: 7 }, (_, i) => ({ name: `P${i + 1}` }));
    expect(detailsText({ learners })).toBe("learners: P1, P2, P3, P4, P5 and 2 more");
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

describe("detailsText", () => {
  it("lists plain values and turns lists into counts", () => {
    const text = detailsText({ count: 3, learners: [{}, {}, {}], reason: "left the company", name: "not repeated" });
    expect(text).toBe("count: 3 · learners: 3 · reason: left the company");
  });
  it("is empty for nothing", () => {
    expect(detailsText(null)).toBe("");
  });
  it("is cut short for a table cell", () => {
    expect(detailsText({ note: "x".repeat(500) }).length).toBeLessThanOrEqual(220);
  });
});
