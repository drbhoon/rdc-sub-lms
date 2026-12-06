import { describe, expect, it } from "vitest";
import { expiryOf, markSetA, publicQuestion, readTextDraft, setASeconds, setBRemaining, type DealtQuestion } from "./kaushal-sitting";
import { SET_B_SECONDS } from "./kaushal-rules";
import { SUBMIT_GRACE_SECONDS } from "./assessment-draft";

const q = (id: string, correct: string, timeSeconds = 30): DealtQuestion => ({ id, question: `Question ${id}`, options: { A: "a", B: "b", C: "c", D: "d" }, correct, timeSeconds });
const dealt = [q("1", "A"), q("2", "B"), q("3", "C"), q("4", "D")];

describe("marking Set A", () => {
  it("counts right answers; an unanswered question is wrong, not missing from the total", () => {
    const marked = markSetA(dealt, { "1": "A", "2": "C", "3": "C" });
    expect(marked.score).toBe(2);
    expect(marked.total).toBe(4);
    expect(marked.questions.map((x) => x.isCorrect)).toEqual([true, false, true, false]);
    expect(marked.questions[3].selected).toBe("");
  });

  it("ignores answers to questions that were never dealt", () => {
    expect(markSetA(dealt, { "99": "A" }).score).toBe(0);
  });

  it("never sends the right answer to the browser", () => {
    expect(JSON.stringify(publicQuestion(dealt[0]))).not.toContain("correct");
  });
});

describe("Set B drafts", () => {
  it("keeps only answers 0 to 9 as text, and cuts a runaway one short", () => {
    const draft = readTextDraft({ "0": "one", "9": "ten", "10": "eleven", x: "no", "2": 5, "3": "y".repeat(10_000) });
    expect(Object.keys(draft).sort()).toEqual(["0", "3", "9"]);
    expect(draft["3"]).toHaveLength(6000);
  });

  it("treats anything else as empty", () => {
    expect(readTextDraft(null)).toEqual({});
    expect(readTextDraft([1, 2])).toEqual({});
    expect(readTextDraft("text")).toEqual({});
  });
});

describe("the clocks", () => {
  const start = new Date("2026-12-06T10:00:00Z");

  it("Set A's time is every question's own time added up, then a grace period", () => {
    expect(setASeconds([{ timeSeconds: 30 }, { timeSeconds: 45 }])).toBe(75);
    const expires = expiryOf({ status: "SET_A", startedAt: start, setAQuestions: [q("1", "A", 30), q("2", "B", 45)] as never, setBStartedAt: null });
    expect(expires!.getTime()).toBe(start.getTime() + (75 + SUBMIT_GRACE_SECONDS) * 1000);
  });

  it("Set B's clock runs from Start, and there is none before it", () => {
    expect(expiryOf({ status: "SET_B", startedAt: start, setAQuestions: null, setBStartedAt: null })).toBeNull();
    const expires = expiryOf({ status: "SET_B", startedAt: start, setAQuestions: null, setBStartedAt: start });
    expect(expires!.getTime()).toBe(start.getTime() + (SET_B_SECONDS + SUBMIT_GRACE_SECONDS) * 1000);
  });

  it("a closed attempt never expires", () => {
    expect(expiryOf({ status: "SUBMITTED", startedAt: start, setAQuestions: null, setBStartedAt: start })).toBeNull();
  });

  it("what is left of Set B is the server's count, never negative", () => {
    expect(setBRemaining(null)).toBe(SET_B_SECONDS);
    expect(setBRemaining(start, new Date(start.getTime() + 5 * 60_000))).toBe(SET_B_SECONDS - 300);
    expect(setBRemaining(start, new Date(start.getTime() + 3 * 3600_000))).toBe(0);
  });
});
