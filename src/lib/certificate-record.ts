import "server-only";
import { certificateBlockers } from "@/lib/certificate-blockers";
import { certificateEligibility, type RequiredPart } from "@/lib/certificate-eligibility";
import { loadCourseGrades } from "@/lib/course-grades";
import { allFeedbackAnswered } from "@/lib/feedback-rules";
import { supersededQuizIds } from "@/lib/superseded-quizzes";
import { db } from "@/lib/db";

export type CertificateRecord = {
  certificateId: string;
  companyName: string;
  completedAt: Date;
  courseTitle: string;
  employeeCode: string;
  employeeName: string;
};

async function loadEnrollment(employeeId: string, courseId: string) {
  return db.enrollment.findUnique({
    where: { employeeId_courseId: { employeeId, courseId } },
    include: {
      employee: { include: { company: true } },
      progress: true,
      course: {
        include: {
          contents: {
            where: { isPublished: true },
            // In the order a learner meets them, so "Module 2" here is the Module 2 on their page.
            orderBy: { version: "asc" },
            include: { lessons: { where: { approvedAt: { not: null } }, orderBy: { order: "asc" } } },
          },
          // Every ACTIVE assessment, not one — a quiz belongs to a module now,
          // and a certificate requires passing every module a teacher put one
          // on, not just whichever quiz happened to exist first.
          assessments: {
            where: { status: "ACTIVE" },
            include: {
              attempts: {
                // The LAST submitted attempt decides, so a retest the admin allowed replaces an earlier pass.
                where: { employeeId, status: "SUBMITTED" },
                orderBy: [{ submittedAt: "desc" }, { startedAt: "desc" }],
                take: 1,
              },
            },
          },
          // Every ACTIVE form, not one — a feedback form belongs to a module
          // now, same as an assessment does, so a course can have several
          // running together.
          feedbackForms: {
            where: { isActive: true },
            include: { responses: { where: { employeeId } } },
          },
        },
      },
    },
  });
}

type LoadedEnrollment = NonNullable<Awaited<ReturnType<typeof loadEnrollment>>>;

/** Every certificate condition, checked. Both the certificate and its explanation come from this. */
async function evaluate(enrollment: LoadedEnrollment, employeeId: string, courseId: string, options: CertificateOptions = {}) {
  const lessonIds = new Set(
    enrollment.course.contents.flatMap((content) => content.lessons.map((lesson) => lesson.id)),
  );
  const completedLessons = enrollment.progress.filter(
    (progress) => lessonIds.has(progress.lessonId) && progress.completedAt,
  ).length;
  // This function is the one both the certificate PAGE and the certificate
  // PDF route call, so it is the actual gate — getting it wrong would let a
  // certificate through on one module's feedback out of several. Every
  // ACTIVE form needs its response(s): a module-scoped form needs its own
  // module covered; a form uploaded before forms were module-scoped (see
  // learn/courses/[id]/page.tsx for the same rule, in full) still needs
  // every published module covered under that one shared form.
  const publishedContentIds = enrollment.course.contents.map((content) => content.id);
  const hasActiveFeedbackForm = enrollment.course.feedbackForms.length > 0;
  const hasSubmittedFeedback = allFeedbackAnswered(enrollment.course.feedbackForms, publishedContentIds);

  // Only the modules a teacher actually quizzed have to be PASSED — a module
  // with no active quiz is not a blocker, same reasoning as a course with no
  // quiz at all was never blocked on "pass the quiz you don't have".
  // The same set the learner page hides, so a quiz they cannot see cannot hold
  // the certificate back.
  const superseded = supersededQuizIds(enrollment.course.assessments, enrollment.course.contents.length);
  const requiredAssessments = enrollment.course.assessments.filter((assessment) => !superseded.has(assessment.id));
  const hasActiveAssessment = requiredAssessments.length > 0;
  const hasPassedAssessment = hasActiveAssessment && requiredAssessments.every((assessment) => assessment.attempts[0]?.passed);

  // The course's own conditions, when an admin has set them: each part at its pass mark, and the total.
  const grades = await loadCourseGrades(courseId, [employeeId]);
  const grade = grades?.byEmployee.get(employeeId)?.grade ?? null;

  // Whatever the weights say, a certificate means the whole course was done: every module's quiz taken, the
  // final assessment sat and, where the course has one, the teacher's assessment given. The weights decide how
  // well; this decides that nothing was skipped (a module given no weight used to be skippable).
  const requiredParts: RequiredPart[] = [];
  if (!options.skipRequiredParts) {
    // Under a weighted scheme a score on an earlier version of a module's quiz still counts (lib/course-grades), so a
    // quiz that was replaced after the learner took it is still a quiz they have done. Without a scheme the
    // "pass every quiz" rule above already asks for the live version.
    const quizzedModules = new Set((await db.assessmentAttempt.findMany({
      where: { employeeId, status: "SUBMITTED", assessment: { courseId, kind: { not: "FINAL" }, status: { in: ["ACTIVE", "INACTIVE"] }, courseContentId: { not: null } } },
      select: { assessment: { select: { courseContentId: true } } },
    })).map((row) => row.assessment.courseContentId));
    const moduleNumber = new Map(enrollment.course.contents.map((content, index) => [content.id, `Module ${index + 1}: ${content.lessons[0]?.title ?? content.originalName}`]));
    for (const assessment of requiredAssessments) {
      if (assessment.kind === "FINAL") continue;
      requiredParts.push({
        key: assessment.courseContentId ? `module:${assessment.courseContentId}` : `whole:${assessment.id}`,
        label: `Quiz for ${(assessment.courseContentId ? moduleNumber.get(assessment.courseContentId) : null) ?? assessment.title}`,
        done: assessment.attempts.length > 0 || quizzedModules.has(assessment.courseContentId),
      });
    }
    const liveFinal = enrollment.course.assessments.find((assessment) => assessment.kind === "FINAL");
    if (liveFinal) {
      // A score on an earlier version of the final still counts, so look across every version.
      const done = liveFinal.attempts.length > 0 || (await db.assessmentAttempt.count({ where: { employeeId, status: "SUBMITTED", assessment: { courseId, kind: "FINAL" } } })) > 0;
      requiredParts.push({ key: "final", label: "Final assessment", done });
    }
    // A teacher cannot assess their own test enrolment, so a teacher testing the course is not held for it.
    if (grades?.scheme.teacherAssessmentEnabled && !enrollment.isTeacherPreview) {
      requiredParts.push({ key: "teacher", label: "Teacher assessment", done: Boolean(grades.byEmployee.get(employeeId)?.teacherEvaluation) });
    }
  }

  const eligibility = certificateEligibility({
    // The course's certificate switch only stops learners downloading their own. An administrator
    // issuing one for a finished learner is not held back by it; every other condition still applies.
    certificateEnabled: options.ignoreCertificateSwitch ? true : enrollment.course.certificateEnabled,
    totalLessons: lessonIds.size,
    completedLessons,
    courseCompleted: true,
    hasActiveAssessment,
    hasPassedAssessment,
    hasActiveFeedbackForm,
    hasSubmittedFeedback,
    grade: grade ? { passed: grade.passed, shortfalls: grade.shortfalls, incompleteKeys: grade.components.filter((component) => component.score === null).map((component) => component.key) } : null,
    requiredParts,
  });

  return { eligibility, completedLessons, totalLessons: lessonIds.size };
}

export type CertificateOptions = {
  /** Administrator downloads only: issue the certificate even when the course has certificates switched off for learners. */
  ignoreCertificateSwitch?: boolean;
  /** Leave out the "every part must have been done" rule: only the course's own conditions. For the Kaushal gate, which has its own. */
  skipRequiredParts?: boolean;
};

export async function getCertificateRecord(employeeId: string, courseId: string, options: CertificateOptions = {}): Promise<CertificateRecord | null> {
  const enrollment = await loadEnrollment(employeeId, courseId);
  if (!enrollment?.completedAt || enrollment.course.status !== "PUBLISHED") return null;
  if (!(await evaluate(enrollment, employeeId, courseId, options)).eligibility.ready) return null;

  return {
    certificateId: `${enrollment.courseId.slice(-4)}-${enrollment.id.slice(-6)}`.toUpperCase(),
    companyName: enrollment.employee.company.name,
    completedAt: enrollment.completedAt,
    courseTitle: enrollment.course.title,
    employeeCode: enrollment.employee.employeeCode,
    employeeName: enrollment.employee.name,
  };
}

/**
 * Why a learner has no certificate for a course: every reason, in plain words, for the administrator
 * who tried to download it. Checks the same conditions as getCertificateRecord, but without stopping at the first.
 */
export async function explainMissingCertificate(employeeId: string, courseId: string, options: CertificateOptions = {}): Promise<{ employeeName: string | null; reasons: string[] }> {
  const enrollment = await loadEnrollment(employeeId, courseId);
  if (!enrollment) {
    const employee = await db.employee.findUnique({ where: { id: employeeId }, select: { name: true } });
    return { employeeName: employee?.name ?? null, reasons: certificateBlockers({ enrolled: false, courseStatus: null, completedAt: null, completedLessons: 0, totalLessons: 0, missing: [] }) };
  }
  const { eligibility, completedLessons, totalLessons } = await evaluate(enrollment, employeeId, courseId, options);
  return {
    employeeName: enrollment.employee.name,
    reasons: certificateBlockers({ enrolled: true, courseStatus: enrollment.course.status, completedAt: enrollment.completedAt, completedLessons, totalLessons, missing: eligibility.missing }),
  };
}

/**
 * Whether a learner has finished a course's own module: every lesson, every quiz and the weighted course result
 * (and the feedback forms), which is the certificate's list without the course's certificate switch. The Kaushal
 * courses use it to open the Kaushal Score Module, so a learner cannot sit the certification before the learning.
 */
export async function courseModuleStatus(employeeId: string, courseId: string): Promise<{ ready: boolean; missing: string[] }> {
  const enrollment = await loadEnrollment(employeeId, courseId);
  if (!enrollment || enrollment.course.status !== "PUBLISHED") return { ready: false, missing: ["You are not enrolled in this course."] };
  const { eligibility } = await evaluate(enrollment, employeeId, courseId, { ignoreCertificateSwitch: true, skipRequiredParts: true });
  return { ready: eligibility.ready, missing: eligibility.missing };
}

/**
 * Whether this learner may see and download their own certificate, and what is still outstanding if not. The
 * learner's course page asks this, and the certificate page and PDF ask getCertificateRecord, which applies the same
 * rule, so the button can never show for a certificate that would then be refused (or the other way round).
 */
export async function certificateStatus(employeeId: string, courseId: string): Promise<{ ready: boolean; missing: string[] }> {
  const enrollment = await loadEnrollment(employeeId, courseId);
  if (!enrollment) return { ready: false, missing: ["You are not enrolled in this course."] };
  const { eligibility } = await evaluate(enrollment, employeeId, courseId);
  const missing = enrollment.completedAt || eligibility.missing.includes("Complete all lessons.") ? eligibility.missing : ["Complete all lessons.", ...eligibility.missing];
  // getCertificateRecord also needs the course published and the enrolment marked complete.
  if (enrollment.course.status !== "PUBLISHED") missing.push("This course is not published at the moment.");
  return { ready: missing.length === 0, missing };
}
