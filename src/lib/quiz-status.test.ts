import { describe, expect, it } from "vitest";
import { decideQuizStatusChange } from "./quiz-status";

const base = { assessmentId: "v1", assessmentIsActive: false, expectedLiveId: "v3", currentLiveId: "v3" };

describe("decideQuizStatusChange", () => {
  it("makes an older version live when the page was up to date", () => {
    expect(decideQuizStatusChange({ ...base, target: "ACTIVE" })).toBe("apply");
  });

  it("refuses to switch off a newer live quiz from an out-of-date page", () => {
    // The page showed v2 live; v3 has since been uploaded. Pressing "Make live" on v1 must not displace v3.
    expect(decideQuizStatusChange({ ...base, target: "ACTIVE", expectedLiveId: "v2" })).toBe("stale");
  });

  it("refuses to make something live when the page showed none live but one now is", () => {
    expect(decideQuizStatusChange({ ...base, target: "ACTIVE", expectedLiveId: "" })).toBe("stale");
  });

  it("takes the live quiz offline when the page was up to date", () => {
    expect(decideQuizStatusChange({ ...base, target: "INACTIVE", assessmentId: "v3", assessmentIsActive: true })).toBe("apply");
  });

  it("does nothing when the quiz was already taken offline by someone else", () => {
    expect(decideQuizStatusChange({ ...base, target: "INACTIVE", assessmentId: "v3", assessmentIsActive: false, expectedLiveId: "v3", currentLiveId: "" })).toBe("stale");
  });

  it("does nothing when asked for the state it is already in", () => {
    expect(decideQuizStatusChange({ ...base, target: "ACTIVE", assessmentId: "v3", assessmentIsActive: true })).toBe("unchanged");
  });
});
