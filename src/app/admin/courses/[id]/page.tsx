import { YoutubeAddForm } from "@/components/youtube-add-form";
import { BookOpen, FileText, GraduationCap, Award, Users, School, Settings } from "lucide-react";
import { AdminHero } from "@/components/admin-ui";
import { CourseHubTiles, type HubTile } from "@/components/course-hub-tiles";
import Link from "next/link";
import { withBase } from "@/lib/base-path";
import { notFound } from "next/navigation";
import { UserRole } from "@prisma/client";
import { setCourseKaushalType } from "@/actions/kaushal";
import { KAUSHAL_NAME, KAUSHAL_TYPES, SET_A, SET_B, isKaushalType } from "@/lib/kaushal-rules";
import { builtInSetB } from "@/lib/kaushal-set-b";
import { deleteCourse, enrollFromTemplate, setCourseActive, updateCourse, updateCourseTeachers } from "@/actions/courses";
import { deleteCourseContent, retryContent } from "@/actions/content";
import { createClassroom, deleteClassroom, updateClassroom } from "@/actions/classrooms";
import { ActionForm } from "@/components/action-form";
import { ClassroomLearnerPicker } from "@/components/classroom-learner-picker";
import { CollapsibleCard } from "@/components/collapsible-card";
import { ClassroomUploadForm } from "@/components/classroom-upload-form";
import { ContentUploadForm } from "@/components/content-upload-form";
import { ProcessingWatcher } from "@/components/processing-watcher";
import { IltPanel } from "@/components/ilt-panel";
import { ReelsPanel } from "@/components/reels-panel";
import { CourseEnrollmentPicker } from "@/components/course-enrollment-picker";
import { ModuleActivities } from "@/components/module-activities";
import { StoppedTestsCard } from "@/components/stopped-tests-card";
import { CourseGradingPanel } from "@/components/course-grading-panel";
import { LearnerQaHistory } from "@/components/learner-qa-history";
import { loadAiHistoryLearners } from "@/lib/ai-history";
import { loadTeacherQaLearners } from "@/lib/teacher-qa";
import { buildLeaderboardRows, formatDuration } from "@/lib/leaderboard";
import { db } from "@/lib/db";
import { loadQuizOfflineNotes } from "@/lib/quiz-offline-notes";
import { env } from "@/lib/env";
import { eligibleLearnerForCourseWhere } from "@/lib/enrollment-eligibility";
import { requireRole } from "@/lib/session";
import { eligibleTeacherWhere } from "@/lib/teacher-eligibility";
import { learnersOnly, notTeacherAttempt } from "@/lib/teacher-preview";

const VIEWS = ["content", "assessments", "kaushal", "learners", "classrooms", "settings"] as const;
type View = (typeof VIEWS)[number];

export default async function CourseAdminPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ view?: string }> }) {
  const viewer = await requireRole(UserRole.ADMIN);
  const isSuperAdmin = viewer.roles.some((grant) => grant.role === UserRole.SUPER_ADMIN);
  const { id } = await params;
  const requested = (await searchParams).view;
  const view: View = (VIEWS as readonly string[]).includes(requested ?? "") ? (requested as View) : "content";
  const course = await db.course.findUnique({
    where: { id },
    include: {
      companies: { include: { company: true } },
      teachers: { include: { user: { include: { employee: true } } } },
      contents: { include: { lessons: true }, orderBy: { version: "desc" } },
      // Real learners only: a teacher's preview of the course is not one.
      enrollments: { where: learnersOnly, include: { employee: { include: { company: true } }, progress: true, classroom: { select: { name: true } } }, orderBy: { employee: { name: "asc" } } },
      classrooms: { include: { teacher: { include: { employee: true } }, _count: { select: { enrollments: { where: learnersOnly } } } }, orderBy: { name: "asc" } },
      // courseContent + its lesson, so the versions table and the leaderboard
      // can both say WHICH MODULE a quiz belongs to now that a course can
      // have several active at once.
      assessments: {
        include: { questions: true, courseContent: { include: { lessons: true } }, attempts: { where: { status: "SUBMITTED", ...notTeacherAttempt }, include: { employee: { include: { company: true } } }, orderBy: [{ scorePercent: "desc" }, { timeTakenSeconds: "asc" }] } },
        orderBy: { version: "desc" },
      },
      // courseContent + its lesson, so the versions table can say WHICH
      // MODULE a form belongs to now that a course can have several active
      // at once.
      feedbackForms: {
        include: { questions: true, courseContent: { include: { lessons: true } }, responses: { include: { employee: true, answers: true }, orderBy: { submittedAt: "desc" } } },
        orderBy: { version: "desc" },
      },
    },
  });
  if (!course) notFound();
  const offlineNotes = await loadQuizOfflineNotes(course.id);

  const testers = await db.enrollment.count({ where: { courseId: id, isTeacherPreview: true } });
  // What learners asked the AI and their teacher is read by a Super Admin or the teacher, not by an Admin.
  const aiLearners = isSuperAdmin ? await loadAiHistoryLearners(id) : [];
  const teacherLearners = isSuperAdmin ? await loadTeacherQaLearners(id, viewer) : [];
  const [employees, companies, teachers] = await Promise.all([
    course.isActive && course.status === "PUBLISHED"
      ? db.employee.findMany({
        where: {
          ...eligibleLearnerForCourseWhere(),
          // A teacher testing the course is listed too, marked (Teacher): they can be enrolled for real.
          enrollments: { none: { courseId: id, isTeacherPreview: false } },
        },
        include: { company: true, user: { include: { roles: true } }, enrollments: { where: { courseId: id, isTeacherPreview: true }, select: { id: true } } },
        orderBy: { name: "asc" },
        // Every active employee is eligible now, and there are ~1536 of them.
        // The old 1000 cap silently truncated the list, and since the picker
        // searches what it was given, anyone past the cut simply could not be
        // found — the same "search finds nothing" symptom in a new disguise.
        take: 10000,
      })
      : Promise.resolve([]),
    db.company.findMany({ orderBy: { name: "asc" } }),
    db.user.findMany({
      where: eligibleTeacherWhere(),
      include: { employee: true },
      orderBy: [{ employee: { name: "asc" } }, { email: "asc" }],
    }),
  ]);

  // Each upload is a module (it carries its own quiz and feedback). The column
  // is still called "version" in the database, which is only the order they
  // were uploaded in; the page lists newest first but numbers oldest first, the
  // same as the learner and teacher pages do.
  // Reference material for the AI is not a module: it is not numbered and no quiz or feedback hangs on it.
  const moduleContents = course.contents.filter((content) => !content.aiOnly);
  const moduleNumber = new Map([...moduleContents].sort((x, y) => x.version - y.version).map((content, index) => [content.id, index + 1]));
  // An AI reference tied to a video module is shown inside that module, never as a card of its own.
  const referencesFor = (moduleId: string) => course.contents.filter((item) => item.aiOnly && item.referenceForId === moduleId);
  const linkedReferenceIds = new Set(course.contents.filter((item) => item.aiOnly && item.referenceForId).map((item) => item.id));
  const videoModules = [...moduleContents]
    .filter((content) => content.type === "VIDEO" || content.type === "YOUTUBE")
    .sort((x, y) => x.version - y.version)
    .map((content) => ({ id: content.id, label: `Module ${moduleNumber.get(content.id)}: ${content.originalName}` }));
  const selectedCompanyIds = new Set(course.companies.map((company) => company.companyId));
  const selectedTeacherIds = new Set(course.teachers.map((teacher) => teacher.userId));
  const totalLessons = course.contents
    .filter((content) => content.isPublished)
    .flatMap((content) => content.lessons.filter((lesson) => lesson.approvedAt))
    .length;

  // A quiz belongs to a module now, so a course can have several ACTIVE at
  // once. The combined leaderboard averages each employee's best score
  // across whichever of those they have attempted (excluding any a teacher
  // marked out of the leaderboard), and sums their time on those attempts —
  // more quizzes attempted costs more time, same as it always did for one.
  const leaderboardAssessments = course.assessments.filter((assessment) => assessment.status === "ACTIVE" && assessment.showLeaderboard);
  const combinedAssessmentByEmployee = new Map<string, {
    employee: (typeof course.assessments)[number]["attempts"][number]["employee"];
    scores: number[];
    totalSeconds: number;
    lastSubmittedAt: Date;
  }>();
  for (const assessment of leaderboardAssessments) {
    const bestPerEmployee = new Map<string, (typeof assessment.attempts)[number]>();
    for (const attempt of assessment.attempts) {
      const existing = bestPerEmployee.get(attempt.employeeId);
      if (!existing || attempt.scorePercent > existing.scorePercent || (attempt.scorePercent === existing.scorePercent && attempt.timeTakenSeconds < existing.timeTakenSeconds)) {
        bestPerEmployee.set(attempt.employeeId, attempt);
      }
    }
    for (const attempt of bestPerEmployee.values()) {
      const entry = combinedAssessmentByEmployee.get(attempt.employeeId)
        ?? { employee: attempt.employee, scores: [], totalSeconds: 0, lastSubmittedAt: attempt.submittedAt ?? attempt.startedAt };
      entry.scores.push(attempt.scorePercent);
      entry.totalSeconds += attempt.timeTakenSeconds;
      const submitted = attempt.submittedAt ?? attempt.startedAt;
      if (submitted > entry.lastSubmittedAt) entry.lastSubmittedAt = submitted;
      combinedAssessmentByEmployee.set(attempt.employeeId, entry);
    }
  }
  const progressLeaderboard = buildLeaderboardRows(course.enrollments.map((enrollment) => ({
    enrollmentId: enrollment.id,
    courseId: course.id,
    courseTitle: course.title,
    employeeCode: enrollment.employee.employeeCode,
    employeeName: enrollment.employee.name,
    companyName: enrollment.employee.company.name,
    enrolledAt: enrollment.enrolledAt,
    startedAt: enrollment.startedAt,
    completedAt: enrollment.completedAt,
    totalLessons,
    completedLessons: enrollment.progress.filter((progress) => progress.completedAt).length,
  })), 5);
  const assessmentLeaderboard = buildLeaderboardRows([...combinedAssessmentByEmployee.entries()].map(([employeeId, entry]) => ({
    enrollmentId: employeeId,
    courseId: course.id,
    courseTitle: course.title,
    employeeCode: entry.employee.employeeCode,
    employeeName: entry.employee.name,
    companyName: entry.employee.company.name,
    enrolledAt: entry.lastSubmittedAt,
    startedAt: entry.lastSubmittedAt,
    completedAt: entry.lastSubmittedAt,
    totalLessons: 100,
    completedLessons: 0,
    assessmentScorePercent: Math.round(entry.scores.reduce((sum, score) => sum + score, 0) / entry.scores.length * 10) / 10,
    completionSecondsOverride: entry.totalSeconds,
  })), 5);

  const kaushalStats = course.kaushalType
    ? await Promise.all([
      db.kaushalAttempt.count({ where: { courseId: course.id } }),
      db.kaushalAttempt.count({ where: { courseId: course.id, status: "SUBMITTED" } }),
      db.kaushalQuestion.count({ where: { type: course.kaushalType } }),
      db.kaushalSetBQuestion.count({ where: { type: course.kaushalType } }),
    ]).then(([attempts, finished, bank, uploadedB]) => ({ attempts, finished, bank, setB: uploadedB || (isKaushalType(course.kaushalType) ? builtInSetB(course.kaushalType).length : 0) }))
    : null;

  const liveQuizzes = course.assessments.filter((assessment) => assessment.status === "ACTIVE").length;
  const tiles: HubTile[] = [
    { key: "content", label: "Content", tag: "Module 1", icon: FileText, stat: `${moduleContents.length} module${moduleContents.length === 1 ? "" : "s"}` },
    { key: "assessments", label: "Assessments", tag: "Module 1", icon: GraduationCap, stat: `${liveQuizzes} live quiz${liveQuizzes === 1 ? "" : "zes"}` },
    { key: "kaushal", label: "Kaushal Score", tag: "Module 2", icon: Award, stat: course.kaushalType ? KAUSHAL_NAME[course.kaushalType as keyof typeof KAUSHAL_NAME] : "Not enabled · set up", dim: !course.kaushalType },
    { key: "learners", label: "Learners", icon: Users, stat: `${course.enrollments.length} enrolled` },
    { key: "classrooms", label: "Classrooms", icon: School, stat: `${course.classrooms.length} classroom${course.classrooms.length === 1 ? "" : "s"} · ${selectedTeacherIds.size} teacher${selectedTeacherIds.size === 1 ? "" : "s"}` },
    { key: "settings", label: "Settings", icon: Settings, stat: `${course.status.replaceAll("_", " ").toLowerCase()} · ${course.isActive ? "active" : "inactive"}` },
  ];

  return <main className="container">
    <AdminHero icon={BookOpen} title={course.title} subtitle={course.description}>
      <div className="hero-meta">
        <span className="status-pill">{course.status.replaceAll("_", " ")}</span>
        <span className="status-pill">{course.isActive ? "Active" : "Inactive"}</span>
      </div>
    </AdminHero>

    <CourseHubTiles basePath={`/admin/courses/${course.id}`} current={view} tiles={tiles} />

    {view === "content" && <section className="form">
        {course.kind === "ILT" && <IltPanel courseId={course.id} />}
        <div className="card">
          <h2>Content</h2>
          <ProcessingWatcher active={course.contents.some((content) => content.processingStatus === "QUEUED" || content.processingStatus === "PROCESSING")} />
          {course.kind === "ILT" && <p className="muted">Live sessions are added in the “Live sessions” panel above.</p>}
          {course.contents.filter((content) => !linkedReferenceIds.has(content.id)).map((content) => <div className="card" key={content.id}>
            <strong>{content.aiOnly ? "AI reference (whole course)" : `Module ${moduleNumber.get(content.id)}`}: {content.originalName}</strong>
            <p><span className="badge">{content.processingStatus}</span> {content.isPublished && <span className="badge">LIVE</span>} {content.aiOnly ? <span className="badge">For the AI assistant only - hidden from learners</span> : content.type === "YOUTUBE" ? <span className="badge">YouTube</span> : content.type === "TEXT" ? <span className="badge">{content.aiGeneratedAt ? "AI-written lesson" : "Written lesson"}</span> : content.type === "ILT" ? <span className="badge">Live session</span> : content.type === "SCORM" ? <><span className="badge">SCORM</span> - {(content.sizeBytes / 1048576).toFixed(1)} MB</> : <>- {(content.sizeBytes / 1048576).toFixed(1)} MB</>}</p>
            {content.processingError && <p className="error">{content.processingError}</p>}
            <p>{content.lessons.length} lesson(s) {content.approvedAt ? "- Approved" : ""}</p>
            {content.type === "SCORM" && content.lessons[0] && <p><Link className="button secondary" href={`/admin/courses/${course.id}/scorm/${content.lessons[0].id}`}>Preview this course</Link></p>}
            <div className="form-row">
              {content.processingStatus === "FAILED" && content.type !== "TEXT" && <form action={retryContent}><input type="hidden" name="contentId" value={content.id} /><button className="secondary">Retry processing</button></form>}
              <ActionForm action={deleteCourseContent} submitLabel={content.isPublished ? "Delete published content" : "Delete content"} buttonClassName="danger">
                <input type="hidden" name="contentId" value={content.id} />
                <label className="checkbox"><input type="checkbox" name="confirmDelete" />Confirm permanent deletion</label>
                {content.isPublished && <span className="muted">This immediately removes the lessons and their learner progress.</span>}
              </ActionForm>
            </div>
            {referencesFor(content.id).map((reference) => <div className="card" key={reference.id}>
              <strong>AI reference for this module: {reference.originalName}</strong>
              <p><span className="badge">{reference.processingStatus}</span> <span className="badge">For the AI assistant only - hidden from learners</span> - {(reference.sizeBytes / 1048576).toFixed(1)} MB</p>
              {reference.processingError && <p className="error">{reference.processingError}</p>}
              <div className="form-row">
                {reference.processingStatus === "FAILED" && <form action={retryContent}><input type="hidden" name="contentId" value={reference.id} /><button className="secondary">Retry processing</button></form>}
                <ActionForm action={deleteCourseContent} submitLabel="Delete AI reference" buttonClassName="danger">
                  <input type="hidden" name="contentId" value={reference.id} />
                  <label className="checkbox"><input type="checkbox" name="confirmDelete" />Confirm permanent deletion</label>
                </ActionForm>
              </div>
            </div>)}
          </div>)}
          {!course.contents.length && <p>No content uploaded.</p>}
          {course.kind !== "ILT" && <>
            <hr />
            <h3>Upload content</h3>
            <ContentUploadForm courseId={course.id} maxMb={course.kind === "SCORM" ? env.MAX_SCORM_UPLOAD_MB : env.MAX_UPLOAD_MB} kind={course.kind} videoModules={videoModules} />
          </>}
          {course.kind === "STANDARD" && <>
            <hr />
            <h3>Or add a YouTube video</h3>
            <YoutubeAddForm courseId={course.id} />
          </>}
        </div>

        <ReelsPanel courseId={course.id} />
    </section>}

    {view === "assessments" && <section className="form">
        <StoppedTestsCard courseId={course.id} viewer={{ employeeId: viewer.employeeId, superAdmin: isSuperAdmin }} />
        <ModuleActivities
          courseId={course.id}
          passPercentage={course.passPercentage}
          modules={moduleContents}
          // The final assessment has no module and is managed in its own card
          // below; left in, it would be listed as an "older upload".
          assessments={course.assessments.filter((assessment) => assessment.kind !== "FINAL")}
          feedbackForms={course.feedbackForms}
          hasFinalAssessment={course.assessments.some((assessment) => assessment.kind === "FINAL" && assessment.status === "ACTIVE")}
          offlineNotes={offlineNotes}
          canChangeStatus
        />

        <CourseGradingPanel courseId={course.id} />
    </section>}

    {view === "kaushal" && <section className="form">
        <div className="card">
          <h2>Module 2 · Kaushal Score Module</h2>
          <p className="muted">On a Kaushal course, the lessons and self assessment are Module 1, the Course Module. Once a learner has finished them, Module 2 opens: the certification test.</p>
          <ol className="kaushal-steps">
            <li>Learner finishes the Course Module: lessons, self assessment and feedback.</li>
            <li>HR schedules a supervised sitting and chooses the supervising manager (Kaushal sittings).</li>
            <li>At the sitting, the manager starts the test from their own sign-in.</li>
            <li>Set A: {SET_A.questions} multiple-choice questions. Pass mark {SET_A.passPercent}%.</li>
            <li>Set B: {SET_B.questions} subjective questions, scored by AI. Pass mark {SET_B.passPercent}%.</li>
            <li>Passing both issues the Kaushal certificate.</li>
          </ol>
          {!course.kaushalType && /kaushal/i.test(course.title) && <p className="error">This looks like a Kaushal course, but it is not set up as one, so learners do not see Module 2. Choose its certification below and save.</p>}
          <ActionForm key={course.kaushalType ?? "none"} action={setCourseKaushalType} submitLabel="Save">
            <input type="hidden" name="courseId" value={course.id} />
            <label>This course certifies
              <select name="kaushalType" defaultValue={course.kaushalType ?? ""}>
                <option value="">Not a Kaushal course</option>
                {KAUSHAL_TYPES.map((type) => <option key={type} value={type}>{KAUSHAL_NAME[type]}</option>)}
              </select>
            </label>
          </ActionForm>
          {course.kaushalType && kaushalStats && <>
            <hr />
            <div className="kaushal-facts">
              <span><strong>{kaushalStats.attempts}</strong>attempt{kaushalStats.attempts === 1 ? "" : "s"}</span>
              <span><strong>{kaushalStats.finished}</strong>finished</span>
              <span><strong>{kaushalStats.bank}</strong>Set A questions in the bank</span>
              <span><strong>{kaushalStats.setB}</strong>Set B questions in the bank</span>
            </div>
            {kaushalStats.bank === 0 && <p className="error">The Set A question bank is empty, so learners cannot start. Upload it on the Kaushal questions page.</p>}
            <p className="button-row"><Link className="button" href={`/admin/kaushal-sittings?course=${course.id}`}>Schedule supervised sittings</Link><Link className="button secondary" href={`/admin/kaushal?type=${course.kaushalType}`}>Kaushal results</Link><Link className="button secondary" href={`/admin/kaushal-questions?type=${course.kaushalType}`}>Question banks (Set A and B)</Link></p>
          </>}
        </div>
    </section>}

    {view === "learners" && <>
      <div className="two-col">
        <section className="form">
        <div className="card">
          <h2>Enroll employees</h2>
          {course.status !== "PUBLISHED" ? <p>Publish this course before enrolling learners.</p> : !course.isActive ? <p>Reactivate this course before enrolling new learners.</p> : <>
            {employees.length ? <CourseEnrollmentPicker
              courseId={course.id}
              employees={employees.map((employee) => ({
                id: employee.id,
                name: employee.name,
                employeeCode: employee.employeeCode,
                email: employee.email,
                companyName: employee.company.name,
                isAdminLearner: employee.user?.roles.some((role) => role.role === UserRole.SUPER_ADMIN) ?? false,
                isTeacherTesting: employee.enrollments.length > 0,
              }))}
            /> : <p>All existing employees are enrolled.</p>}

            <hr />
            <h3>Or upload a roster</h3>
            <p className="muted">
              For a full class list at once. Matches existing employees by e-mail;
              an e-mail nobody has seen — an intern, for example — is registered
              as a new learner and enrolled in the same step.{" "}
              <a href={withBase("/api/templates/enrollment")}>Download the template</a>.
            </p>
            <ActionForm action={enrollFromTemplate} submitLabel="Upload and enroll">
              <input type="hidden" name="courseId" value={course.id} />
              <label>Roster CSV or Excel<input type="file" name="file" accept=".csv,.xlsx,.xls" required /></label>
            </ActionForm>
          </>}
        </div>
        </section>
        <aside className="form">
          <div className="card"><p><Link className="button secondary" href={`/admin/courses/${course.id}/learners`}>{course.enrollments.length} enrolled learner{course.enrollments.length === 1 ? "" : "s"}{testers ? ` and ${testers} teacher${testers === 1 ? "" : "s"} testing` : ""} - view and remove</Link></p></div>
        {course.leaderboardEnabled && <div className="card">
          <h2>Toppers</h2>
          <p className="muted">{assessmentLeaderboard.length ? "Formula: assessment score 70% + assessment speed 30%. Assessment score is averaged across every quiz-eligible module attempted." : "Formula: progress score 70% + speed score 30%."}</p>
          <ol className="leaderboard-list">
            {(assessmentLeaderboard.length ? assessmentLeaderboard : progressLeaderboard).map((row) => <li key={row.enrollmentId}>
              <strong>{row.employeeName}</strong>
              <span>{row.rankScore}% - {formatDuration(row.completionSeconds)}</span>
            </li>)}
          </ol>
          {!(assessmentLeaderboard.length ? assessmentLeaderboard : progressLeaderboard).length && <p>No learner progress yet.</p>}
        </div>}
        {isSuperAdmin && <div className="card">
          <h2>Learner Q&amp;A History (AI &amp; Teacher)</h2>
          <LearnerQaHistory courseId={course.id} aiLearners={aiLearners} teacherLearners={teacherLearners} />
        </div>}
        </aside>
      </div>
    </>}

    {view === "classrooms" && <>
      <div className="two-col">
        <section className="form">
        <CollapsibleCard title="Classrooms" summary={`${course.classrooms.length} classroom${course.classrooms.length === 1 ? "" : "s"}`}>
          <p className="muted">A classroom groups learners under one teacher. Assessments, feedback and the leaderboard stay course-wide; a classroom decides who a teacher sees.</p>
          <ActionForm action={createClassroom} submitLabel="Create classroom">
            <input type="hidden" name="courseId" value={course.id} />
            <label>Classroom name<input name="name" placeholder="Class Room No 1" required /></label>
            <label>Teacher<select name="teacherUserId" defaultValue="">
              <option value="">Unassigned for now</option>
              {teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.employee?.name ?? teacher.email}</option>)}
            </select></label>
          </ActionForm>
          {course.classrooms.length > 0 && <div className="table-wrap scroll-list"><table><thead><tr><th>Classroom</th><th>Teacher</th><th>Learners</th><th>Action</th></tr></thead><tbody>
            {course.classrooms.map((room) => <tr key={room.id}>
              <td>{room.name}</td>
              <td>{room.teacher ? (room.teacher.employee?.name ?? room.teacher.email) : <span className="muted">Unassigned</span>}</td>
              <td>{room._count.enrollments}</td>
              <td>{room._count.enrollments === 0
                ? <ActionForm action={deleteClassroom} submitLabel="Delete" buttonClassName="danger"><input type="hidden" name="classroomId" value={room.id} /></ActionForm>
                : <span className="muted">Move learners out to delete</span>}</td>
            </tr>)}
          </tbody></table></div>}
          {course.classrooms.length > 0 && <ActionForm action={updateClassroom} submitLabel="Rename or reassign">
            <label>Classroom<select name="classroomId" required>
              {course.classrooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
            </select></label>
            <label>New name<input name="name" placeholder="Class Room No 1" required /></label>
            <label>Teacher<select name="teacherUserId" defaultValue="">
              <option value="">Unassigned</option>
              {teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.employee?.name ?? teacher.email}</option>)}
            </select></label>
          </ActionForm>}
          {course.enrollments.length > 0 && course.classrooms.length > 0 && <>
            <hr />
            <h3>Put learners in a classroom</h3>
            <ClassroomLearnerPicker
              courseId={course.id}
              rooms={course.classrooms.map((room) => ({ id: room.id, name: room.name }))}
              learners={course.enrollments.map((enrollment) => ({
                enrollmentId: enrollment.id,
                name: enrollment.employee.name,
                employeeCode: enrollment.employee.employeeCode,
                email: enrollment.employee.email,
                classroomId: enrollment.classroomId,
              }))}
            />
          </>}
          <hr />
          <h3>Set up classrooms from a file</h3>
          <p className="muted">
            For many classrooms at once — for example 50 classrooms of 10 learners, each with its own teacher. One row per learner:
            the file creates the classrooms, assigns their teachers, enrols anyone not yet on the course and places everyone.
            Nothing is saved unless the whole file is correct.{" "}
            <a href={withBase("/api/templates/classrooms")}>Download the template</a>.
          </p>
          <ClassroomUploadForm courseId={course.id} />
        </CollapsibleCard>
        </section>
        <aside className="form">
        <CollapsibleCard title="Assign Teachers – Click for entire list" summary={`${selectedTeacherIds.size} assigned`}>
          <ActionForm action={updateCourseTeachers} submitLabel="Save teacher assignment">
            <input type="hidden" name="courseId" value={course.id} />
            {teachers.length ? teachers.map((teacher) => <label className="checkbox" key={teacher.id}>
              <input type="checkbox" name="teacherIds" value={teacher.id} defaultChecked={selectedTeacherIds.has(teacher.id)} />{teacher.employee?.name ?? teacher.email}
            </label>) : <p className="muted">No active teachers are available. Grant teacher role from Employees first.</p>}
          </ActionForm>
        </CollapsibleCard>
        </aside>
      </div>
    </>}

    {view === "settings" && <>
      <div className="two-col">
        <section className="form">
        <div className="card">
          <h2>Edit course</h2>
          <ActionForm action={updateCourse} submitLabel="Save course changes">
            <input type="hidden" name="courseId" value={course.id} />
            <label>Course title<input name="title" required defaultValue={course.title} /></label>
            <label>Category<input name="category" required defaultValue={course.category} /></label>
            <label>Description<textarea name="description" required defaultValue={course.description} /></label>
            <div className="form-row">
              <label>Duration (minutes)<input name="durationMinutes" type="number" min="1" defaultValue={course.durationMinutes} /></label>
              <label>Pass percentage<input name="passPercentage" type="number" min="1" max="100" defaultValue={course.passPercentage} /></label>
            </div>
            <label>AI token allowance<input name="aiTokenLimit" type="number" min="0" defaultValue={course.aiTokenLimit} /></label>
            <fieldset>
              <legend>Applicable companies</legend>
              {companies.map((company) => <label className="checkbox" key={company.id}>
                <input type="checkbox" name="companyIds" value={company.id} defaultChecked={selectedCompanyIds.has(company.id)} />{company.name}
              </label>)}
            </fieldset>
            <label className="checkbox"><input type="checkbox" name="certificateEnabled" defaultChecked={course.certificateEnabled} />Certificate enabled</label>
            <label className="checkbox"><input type="checkbox" name="leaderboardEnabled" defaultChecked={course.leaderboardEnabled} />Leaderboard enabled</label>
          </ActionForm>
        </div>
        </section>
        <aside className="form">
        <div className="card">
          <h2>Course controls</h2>
          <p><strong>Teachers:</strong> {course.teachers.length ? course.teachers.map((t) => t.user.employee?.name ?? t.user.email).join(", ") : "None assigned"}</p>
          <p><strong>Companies:</strong> {course.companies.map((c) => c.company.name).join(", ")}</p>
          <p><strong>Duration:</strong> {course.durationMinutes} minutes</p>
          <p><strong>Enrolled:</strong> {course.enrollments.length}</p>
          {!course.isActive && <p className="message">Inactive courses remain visible to already enrolled learners, but new enrolments are blocked.</p>}
          <form action={setCourseActive}>
            <input type="hidden" name="courseId" value={course.id} />
            <input type="hidden" name="isActive" value={course.isActive ? "false" : "true"} />
            <button className="secondary">{course.isActive ? "Set course inactive" : "Reactivate course"}</button>
          </form>
          {isSuperAdmin && <ActionForm action={deleteCourse} submitLabel="Permanently delete course" buttonClassName="danger">
            <input type="hidden" name="courseId" value={course.id} />
            <p className="error">This deletes all content, enrollments, progress, assessments, feedback, certificates and AI history.</p>
            <label>Type the course title to confirm<input name="confirmTitle" autoComplete="off" placeholder={course.title} /></label>
          </ActionForm>}
        </div>
        </aside>
      </div>
    </>}
  </main>;
}
