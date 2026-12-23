import { describe, expect, it } from "vitest";
import { certificateEligibility } from "./certificate-eligibility";

const completeInput = {
  certificateEnabled: true,
  totalLessons: 2,
  completedLessons: 2,
  courseCompleted: true,
  hasActiveAssessment: true,
  hasPassedAssessment: true,
  hasActiveFeedbackForm: true,
  hasSubmittedFeedback: true,
};

describe("certificateEligibility", () => {
  it("allows certificate only after lessons, assessment, and feedback are complete", () => {
    expect(certificateEligibility(completeInput).ready).toBe(true);
  });

  it("blocks certificate before assessment is passed", () => {
    const result = certificateEligibility({ ...completeInput, hasPassedAssessment: false });
    expect(result.ready).toBe(false);
    expect(result.missing).toContain("Pass the MCQ assessment.");
  });

  it("blocks certificate before feedback is submitted", () => {
    const result = certificateEligibility({ ...completeInput, hasSubmittedFeedback: false });
    expect(result.ready).toBe(false);
    expect(result.missing).toContain("Submit course feedback.");
  });

  it("does not block a course with no assessment configured", () => {
    const result = certificateEligibility({ ...completeInput, hasActiveAssessment: false, hasPassedAssessment: false });
    expect(result.ready).toBe(true);
  });

  it("does not block a course with no feedback form configured", () => {
    const result = certificateEligibility({ ...completeInput, hasActiveFeedbackForm: false, hasSubmittedFeedback: false });
    expect(result.ready).toBe(true);
  });
});

describe("certificate with the course's conditions", () => {
  it("is held back by the conditions, whatever the old quiz rule says", () => {
    const result = certificateEligibility({
      ...completeInput,
      hasActiveAssessment: true, hasPassedAssessment: true,
      grade: { passed: false, shortfalls: ["Final assessment: you scored 60%, and 70% is needed."] },
    });
    expect(result.ready).toBe(false);
    expect(result.missing).toEqual(["Final assessment: you scored 60%, and 70% is needed."]);
  });

  it("is ready when the conditions are met, even if a quiz was not 'passed' by its old mark", () => {
    const result = certificateEligibility({ ...completeInput, hasActiveAssessment: true, hasPassedAssessment: false, grade: { passed: true, shortfalls: [] } });
    expect(result.ready).toBe(true);
  });

  it("still needs the lessons and the feedback", () => {
    const result = certificateEligibility({ ...completeInput, hasSubmittedFeedback: false, hasActiveFeedbackForm: true, grade: { passed: true, shortfalls: [] } });
    expect(result.missing).toEqual(["Submit course feedback."]);
  });
});

describe("certificate needs every part of the course done", () => {
  const parts = [
    { key: "module:a", label: "Module 1: Safety", done: true },
    { key: "module:b", label: "Module 2: Mixing", done: true },
    { key: "teacher", label: "Teacher assessment", done: true },
    { key: "final", label: "Final assessment", done: true },
  ];
  const withParts = (changes: Partial<(typeof parts)[number]>[] ) => parts.map((part, index) => ({ ...part, ...changes[index] }));

  it("is ready when all four are done", () => {
    expect(certificateEligibility({ ...completeInput, grade: { passed: true, shortfalls: [] }, requiredParts: parts }).ready).toBe(true);
  });

  it("holds the certificate back for a module quiz the weights left out of the result", () => {
    // The result passes (that module weighs nothing), but the module was never done.
    const result = certificateEligibility({ ...completeInput, grade: { passed: true, shortfalls: [], incompleteKeys: [] }, requiredParts: withParts([{}, { done: false }]) });
    expect(result.ready).toBe(false);
    expect(result.missing).toEqual(["Module 2: Mixing: not done yet."]);
  });

  it("holds the certificate back for a teacher assessment that carries no weight", () => {
    const result = certificateEligibility({ ...completeInput, grade: { passed: true, shortfalls: [] }, requiredParts: withParts([{}, {}, { done: false }]) });
    expect(result.missing).toEqual(["Teacher assessment: not done yet."]);
  });

  it("holds the certificate back for a final nobody sat, on a course with no weights at all", () => {
    const result = certificateEligibility({ ...completeInput, grade: null, requiredParts: withParts([{}, {}, {}, { done: false }]) });
    expect(result.ready).toBe(false);
    expect(result.missing).toEqual(["Final assessment: not done yet."]);
  });

  it("does not say a part twice when the result already reported it", () => {
    const result = certificateEligibility({
      ...completeInput,
      grade: { passed: false, shortfalls: ["Final assessment: not done yet."], incompleteKeys: ["final"] },
      requiredParts: withParts([{}, {}, {}, { done: false }]),
    });
    expect(result.missing).toEqual(["Final assessment: not done yet."]);
  });
});
