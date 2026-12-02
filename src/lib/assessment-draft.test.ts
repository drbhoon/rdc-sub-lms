import { describe, expect, it } from "vitest";
import { combineDrafts, pastSubmitting, readDraft, sameDraft, scoreDraft, SUBMIT_GRACE_SECONDS } from "./assessment-draft";

describe("answers saved during a test", () => {
  it("keeps only real answers from whatever it is given", () => {
    expect(readDraft({ q1: "A", q2: "E", q3: 4, q4: null, q5: "D" })).toEqual({ q1: "A", q5: "D" });
    expect(readDraft(null)).toEqual({});
    expect(readDraft(["A"])).toEqual({});
    expect(readDraft("A")).toEqual({});
  });

  it("drops nothing from either copy, and the later one wins a disagreement", () => {
    const server = { answers: { q1: "A", q2: "B" } as const, at: 100 };
    const device = { answers: { q2: "C", q3: "D" } as const, at: 200 };
    expect(combineDrafts(server, device)).toEqual({ q1: "A", q2: "C", q3: "D" });
    expect(combineDrafts(server, { ...device, at: 50 })).toEqual({ q1: "A", q2: "B", q3: "D" });
  });

  it("marks against the offered questions only", () => {
    const questions = [{ id: "q1", correctOption: "A" }, { id: "q2", correctOption: "B" }, { id: "q3", correctOption: "C" }];
    const result = scoreDraft(questions, { q1: "A", q2: "D", other: "A" }, 30);
    expect(result).toMatchObject({ correctAnswers: 1, totalQuestions: 3, scorePercent: 33.3, passed: true });
    expect(result.answers.map((answer) => answer.selectedOption)).toEqual(["A", "D", null]);
  });

  it("compares drafts by their answers", () => {
    expect(sameDraft({ a: "A", b: "B" }, { b: "B", a: "A" })).toBe(true);
    expect(sameDraft({ a: "A" }, { a: "A", b: "B" })).toBe(false);
  });

  it("waits out the time limit and the grace before submitting for someone", () => {
    const start = new Date("2026-12-02T10:00:00Z");
    const after = (seconds: number) => new Date(start.getTime() + seconds * 1000);
    expect(pastSubmitting(start, 1800, after(1800 + SUBMIT_GRACE_SECONDS - 1))).toBe(false);
    expect(pastSubmitting(start, 1800, after(1800 + SUBMIT_GRACE_SECONDS))).toBe(true);
  });
});
