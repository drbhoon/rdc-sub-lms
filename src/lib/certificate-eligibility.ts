/** One part of a course that a learner must have done before a certificate, whatever weight the course gives it. */
export type RequiredPart = {
  /** Matches the result's own keys ("module:<id>", "teacher", "final"), so a part the result already reports is not said twice. */
  key: string;
  label: string;
  done: boolean;
};

export type CertificateEligibilityInput = {
  certificateEnabled: boolean;
  totalLessons: number;
  completedLessons: number;
  courseCompleted: boolean;
  hasActiveAssessment: boolean;
  hasPassedAssessment: boolean;
  hasActiveFeedbackForm: boolean;
  hasSubmittedFeedback: boolean;
  /**
   * The weighted course result, when an admin has set the course's scheme.
   * It then decides the assessment conditions (each part's pass mark and the
   * overall pass mark) in place of "pass every quiz". Absent: the old rule.
   * `incompleteKeys` are the parts of it with no score yet.
   */
  grade?: { passed: boolean; shortfalls: string[]; incompleteKeys?: string[] } | null;
  /**
   * Every module's quiz, the final assessment and (when the course has one) the teacher assessment must have been done,
   * even where the course's weights leave a part out of the result (a module given no weight, a teacher assessment
   * given none). A learner is not certified for a course they have not finished.
   */
  requiredParts?: RequiredPart[];
};

export function certificateEligibility(input: CertificateEligibilityInput) {
  const missing: string[] = [];

  if (!input.certificateEnabled) missing.push("Certificate is disabled for this course.");
  if (!input.totalLessons) missing.push("No published lessons are available.");
  if (!input.courseCompleted || input.completedLessons < input.totalLessons) missing.push("Complete all lessons.");
  // A course (or a module within it) with no assessment or no feedback form
  // configured is never a blocker — only what a teacher actually set up has
  // to be completed. This mirrors the per-module gate in
  // learn/courses/[id]/page.tsx and certificate-record.ts, which already
  // skip modules with nothing configured on them.
  if (input.grade) {
    if (!input.grade.passed) missing.push(...input.grade.shortfalls);
  } else if (input.hasActiveAssessment && !input.hasPassedAssessment) missing.push("Pass the MCQ assessment.");
  // What the result above already reported is not repeated.
  const reported = new Set(input.grade?.incompleteKeys ?? []);
  for (const part of input.requiredParts ?? []) {
    if (!part.done && !reported.has(part.key)) missing.push(`${part.label}: not done yet.`);
  }
  if (input.hasActiveFeedbackForm && !input.hasSubmittedFeedback) missing.push("Submit course feedback.");

  return {
    ready: missing.length === 0,
    missing,
  };
}
