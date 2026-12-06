import { describe, expect, it } from "vitest";
import { SET_A, SET_B, cleanOption, summarize } from "./kaushal-rules";

const partA = (score: number, total = SET_A.questions) => ({ score, total });
const setB = (points: number, max = SET_B.questions * 5) => ({ points, max });
const done = (partAValue: ReturnType<typeof partA> | null, evaluation: ReturnType<typeof setB> | null = null, evalStatus: string | null = null) =>
  summarize({ finished: true, partA: partAValue, evaluation, evalStatus });

describe("Kaushal scheme (HR, 2026-11-25)", () => {
  it("is the scheme HR set", () => {
    expect([SET_A.questions, SET_A.passPercent, SET_A.weight]).toEqual([30, 80, 0.4]);
    expect([SET_B.questions, SET_B.passPercent, SET_B.weight]).toEqual([10, 60, 0.6]);
  });

  it("Set A below 80% ends the test: not qualified, no final score", () => {
    const s = done(partA(23)); // 76.7%
    expect(s.verdict).toBe("not_qualified");
    expect(s.setA?.percent).toBe(76.7);
    expect(s.final).toBeNull();
  });

  it("exactly 80% in Set A qualifies", () => {
    expect(summarize({ finished: false, partA: partA(24), evaluation: null, evalStatus: null }).setA?.pass).toBe(true);
  });

  it("both sets passed: PASS with the 40/60 weighted final", () => {
    const s = done(partA(27), setB(35)); // 90% and 70%
    expect(s.verdict).toBe("pass");
    expect(s.final).toBe(78);
  });

  it("Set B below 60% is a FAIL, with the final still shown", () => {
    const s = done(partA(30), setB(29)); // 100% and 58%
    expect(s.verdict).toBe("fail");
    expect(s.final).toBe(74.8);
  });

  it("exactly 60% in Set B passes", () => {
    expect(done(partA(24), setB(30)).verdict).toBe("pass");
  });

  it("scoring states", () => {
    expect(done(partA(28), null, "queued").verdict).toBe("evaluating");
    expect(done(partA(28), null, "running").verdict).toBe("evaluating");
    expect(done(partA(28), null, "failed").verdict).toBe("eval_failed");
    expect(done(partA(28), null, null).verdict).toBe("not_scored");
  });

  it("a result with a failing Set A shows as not qualified even when Set B was somehow scored", () => {
    expect(done(partA(15, 25), setB(40)).verdict).toBe("not_qualified");
  });

  it("not finished", () => {
    expect(summarize({ finished: false, partA: null, evaluation: null, evalStatus: null }).verdict).toBe("not_started");
    expect(summarize({ finished: false, partA: partA(25), evaluation: null, evalStatus: null }).verdict).toBe("in_progress");
  });

  it("Set B with no Set A (a result from before MCQs existed)", () => {
    expect(done(null, setB(40)).verdict).toBe("no_set_a");
  });

  it("an option letter is cleaned, anything else is nothing", () => {
    expect(cleanOption(" b ")).toBe("B");
    expect(cleanOption("Option C")).toBe("");
    expect(cleanOption(null)).toBe("");
  });
});
