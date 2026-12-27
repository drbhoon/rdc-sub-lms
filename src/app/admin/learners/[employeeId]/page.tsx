import { Bot, CheckCheck, Library, Pencil, UserRound } from "lucide-react";
import { AdminHero, StatTile, toneAt } from "@/components/admin-ui";
import { notFound } from "next/navigation";
import { UserRole } from "@prisma/client";
import { allowPhotoChange, lockPhoto } from "@/actions/photo";
import { audit } from "@/lib/audit";
import { getCertificateRecord } from "@/lib/certificate-record";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { formatIst } from "@/lib/ist";
import { ConfirmFormButton } from "@/components/confirm-form-button";

function answerText(value: unknown) {
  if (Array.isArray(value)) return value.map(String).join("; ");
  return String(value ?? "");
}

export default async function LearnerActivityPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const { employeeId } = await params;
  const employee = await db.employee.findUnique({
    where: { id: employeeId },
    include: {
      company: true,
      enrollments: {
        include: { course: true, progress: { include: { lesson: true }, orderBy: { updatedAt: "desc" } } },
        orderBy: { enrolledAt: "desc" },
      },
      // courseContent + its lesson, so each attempt can say WHICH module its
      // quiz belongs to -- a course can have several active quizzes now.
      assessmentAttempts: {
        include: { assessment: { include: { course: true, courseContent: { include: { lessons: true } } } }, answers: { include: { question: true } } },
        orderBy: { startedAt: "desc" },
      },
      feedbackResponses: {
        // courseContent + its lesson, so each response can say WHICH module
        // it is about -- with feedback answered per module, a learner who
        // finished three modules of one course now has three rows here, and
        // without this they would look like unexplained duplicates.
        include: { form: { include: { course: true } }, courseContent: { include: { lessons: true } }, answers: { include: { question: true } } },
        orderBy: { submittedAt: "desc" },
      },
      aiInteractions: { include: { course: true }, orderBy: { createdAt: "desc" }, take: 1000 },
    },
  });
  if (!employee) notFound();
  const photo = await db.userPhoto.findFirst({ where: { user: { employeeId: employee.id } }, select: { unlockedAt: true, unlockedById: true, updatedAt: true } });
  // Which finished courses have a certificate to download, by the same rules the learner faces.
  const certificateCourses = new Set<string>();
  for (const enrollment of employee.enrollments) {
    if (enrollment.completedAt && await getCertificateRecord(employee.id, enrollment.courseId, { ignoreCertificateSwitch: true })) certificateCourses.add(enrollment.courseId);
  }
  await audit(actor.id, "LEARNER_ACTIVITY_VIEWED", "Employee", employee.id, { employeeCode: employee.employeeCode });

  return <main className="container">
    <div className="view-only-banner"><strong>View-only learner activity</strong><span>You are viewing recorded activity as an administrator. No learner data can be changed from this page.</span></div>
    <p>
      <a className="button secondary" href={withBase("/admin/employees")}>Back to employees</a>{" "}
      <a className="button" href={withBase(`/api/view-as/start?employee=${employee.id}`)}>View as this learner</a>
      <span className="muted"> The portal exactly as they see it, read-only.</span>
    </p>
    <AdminHero icon={UserRound} title={employee.name} subtitle={`${employee.employeeCode} · ${employee.email} · ${employee.company.name} · ${employee.designation}`} />
    <section className="card photo-admin">
      {photo
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={withBase(`/api/photo/employee/${employee.id}?v=${photo.updatedAt.getTime()}`)} alt={`Photo of ${employee.name}`} width={96} height={96} />
        : <div className="photo-none" aria-hidden="true">?</div>}
      <div>
        <h2>Photo</h2>
        {!photo && <p className="muted">Not given yet. They are asked for it the next time they use LMS, and nothing else opens until they give it.</p>}
        {photo && !photo.unlockedAt && <>
          <p className="muted">Given {formatIst(photo.updatedAt)} and locked. They cannot change it unless you allow it.</p>
          <ConfirmFormButton action={allowPhotoChange} fields={{ employeeId: employee.id }} label="Allow photo change"
            question={`Let ${employee.name} replace their photo? They will be asked for a new one the next time they use LMS.`} />
        </>}
        {photo?.unlockedAt && <>
          <p className="muted">{photo.unlockedById ? "A change was allowed" : "The photo shows no clear face, so a new one was asked for"} on {formatIst(photo.unlockedAt)}. They are asked for a new photo the next time they use LMS, and it locks again when they save.</p>
          <form action={lockPhoto}><input type="hidden" name="employeeId" value={employee.id} /><button className="secondary">Withdraw permission</button></form>
        </>}
      </div>
    </section>
    <div className="stat-grid">
      <StatTile icon={Library} value={employee.enrollments.length} label="Course enrolments" tone={toneAt(0)} />
      <StatTile icon={CheckCheck} value={employee.enrollments.filter((item) => item.status === "COMPLETED").length} label="Courses completed" tone={toneAt(1)} />
      <StatTile icon={Pencil} value={employee.assessmentAttempts.filter((item) => item.status === "SUBMITTED").length} label="Assessment attempts" tone={toneAt(2)} />
      <StatTile icon={Bot} value={employee.aiInteractions.length} label="AI questions in retained history" tone={toneAt(3)} />
    </div>

    <section className="card dashboard-row"><h2>Courses and progress</h2><div className="table-wrap"><table><thead><tr><th>Course</th><th>Status</th><th>Enrolled</th><th>Started</th><th>Completed</th><th>Lessons touched</th><th>Lessons completed</th><th>Certificate</th></tr></thead><tbody>
      {employee.enrollments.map((enrollment) => <tr key={enrollment.id}><td>{enrollment.course.title}</td><td>{enrollment.status.replaceAll("_", " ")}</td><td>{formatIst(enrollment.enrolledAt)}</td><td>{formatIst(enrollment.startedAt)}</td><td>{formatIst(enrollment.completedAt)}</td><td>{enrollment.progress.length}</td><td>{enrollment.progress.filter((item) => item.completedAt).length}</td><td>{certificateCourses.has(enrollment.courseId) ? <a href={withBase(`/api/courses/${enrollment.courseId}/certificate?employee=${employee.id}`)}>Download certificate</a> : <span className="muted">{enrollment.completedAt ? "Conditions not met" : "-"}</span>}</td></tr>)}
      {!employee.enrollments.length && <tr><td colSpan={8}>No course enrolments.</td></tr>}
    </tbody></table></div></section>

    <section className="card"><h2>Lesson activity</h2><div className="table-wrap"><table><thead><tr><th>Course</th><th>Lesson</th><th>Pages viewed</th><th>Watched seconds</th><th>Completed</th><th>Last activity</th></tr></thead><tbody>
      {employee.enrollments.flatMap((enrollment) => enrollment.progress.map((progress) => <tr key={progress.id}><td>{enrollment.course.title}</td><td>{progress.lesson.title}</td><td>{Array.isArray(progress.viewedPages) ? progress.viewedPages.length : 0}</td><td>{progress.watchedSeconds}</td><td>{progress.completedAt ? "Yes" : "No"}</td><td>{formatIst(progress.updatedAt)}</td></tr>))}
      {!employee.enrollments.some((enrollment) => enrollment.progress.length) && <tr><td colSpan={6}>No lesson activity.</td></tr>}
    </tbody></table></div></section>

    <section className="card"><h2>Assessment attempts</h2><div className="table-wrap"><table><thead><tr><th>Course</th><th>Module</th><th>Assessment</th><th>Attempt</th><th>Status</th><th>Score</th><th>Correct</th><th>Answers</th><th>Started</th><th>Submitted</th></tr></thead><tbody>
      {employee.assessmentAttempts.map((attempt) => <tr key={attempt.id}><td>{attempt.assessment.course.title}</td><td>{attempt.assessment.courseContent?.lessons[0]?.title ?? "Whole course"}</td><td>{attempt.assessment.title} v{attempt.assessment.version}</td><td>{attempt.attemptNumber}</td><td>{attempt.status.replaceAll("_", " ")}{attempt.status === "SUBMITTED" ? attempt.passed ? " · Passed" : " · Not passed" : ""}</td><td>{attempt.status === "SUBMITTED" ? `${attempt.scorePercent}%` : ""}</td><td>{attempt.status === "SUBMITTED" ? `${attempt.correctAnswers}/${attempt.totalQuestions}` : ""}</td><td>{attempt.answers.sort((a, b) => a.question.order - b.question.order).map((answer) => `Q${answer.question.order}: ${answer.selectedOption ?? "blank"} ${answer.isCorrect ? "✓" : "✗"}`).join("; ")}</td><td>{formatIst(attempt.startedAt)}</td><td>{formatIst(attempt.submittedAt)}</td></tr>)}
      {!employee.assessmentAttempts.length && <tr><td colSpan={10}>No assessment attempts.</td></tr>}
    </tbody></table></div></section>

    <section className="card"><h2>Feedback responses</h2>{employee.feedbackResponses.map((response) => <div className="activity-group" key={response.id}><h3>{response.form.course.title} · {response.courseContent?.lessons[0]?.title ?? (response.form.kind === "FINAL" ? "Final assessment" : "Whole course")} <span className="muted">({response.form.title} v{response.form.version})</span></h3><p className="muted">Submitted {formatIst(response.submittedAt)}</p><ol>{response.answers.sort((a, b) => a.question.order - b.question.order).map((answer) => <li key={answer.id}><strong>{answer.question.questionText}</strong><br />{answerText(answer.value)}</li>)}</ol></div>)}{!employee.feedbackResponses.length && <p>No feedback submitted.</p>}</section>

    <section className="card"><h2>AI question and answer history</h2><div className="table-wrap"><table><thead><tr><th>Course</th><th>Mode</th><th>Language</th><th>Question</th><th>Answer / Status</th><th>Date</th></tr></thead><tbody>
      {employee.aiInteractions.map((item) => <tr key={item.id}><td>{item.course.title}</td><td>{item.channel}</td><td>{item.language?.toUpperCase() ?? ""}</td><td>{item.question}</td><td>{item.answer ?? item.error ?? item.status}</td><td>{formatIst(item.createdAt)}</td></tr>)}
      {!employee.aiInteractions.length && <tr><td colSpan={6}>No AI history.</td></tr>}
    </tbody></table></div></section>
  </main>;
}
