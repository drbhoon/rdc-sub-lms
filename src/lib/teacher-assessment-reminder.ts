/**
 * Reminding teachers who have not yet submitted the Teacher assessment. Pure, so the rules and the wording can be tested.
 *
 * Who owes an assessment: a teacher assesses their own classroom's learners; a teacher who runs no classroom on the
 * course sees, and assesses, everyone there (see lib/classroom-scope). So a learner with no assessment yet is owed by their
 * classroom's teacher, or, when they have none, by every teacher on the course who runs no classroom. Learners no
 * teacher can assess are counted and reported to the administrator instead of being silently dropped.
 */

export type ReminderLearner = {
  enrollmentId: string;
  classroomName: string | null;
  enrolledAt: Date;
  name: string;
  employeeCode: string;
  /** The teacher of the learner's classroom, if they are in one that has a teacher. */
  classroomTeacherUserId: string | null;
  /** Whether a teacher assessment has already been saved for them. */
  assessed: boolean;
};

export type ReminderCourse = {
  id: string;
  title: string;
  learners: ReminderLearner[];
  /** The teachers assigned to the course: the only ones who can open its assessment form. */
  teacherUserIds: string[];
  /** Teachers who run at least one classroom on this course (and so see only their own learners). */
  classroomOwnerIds: string[];
};

export type ReminderTeacher = { userId: string; name: string; email: string };

export type ReminderTarget = {
  teacher: ReminderTeacher;
  courses: { id: string; title: string; learners: { name: string; employeeCode: string }[] }[];
};

/** One learner still waiting for a Teacher assessment, and who can give it. */
export type WaitingLearner = {
  enrollmentId: string;
  courseId: string;
  courseTitle: string;
  name: string;
  employeeCode: string;
  classroomName: string | null;
  enrolledAt: Date;
  /** Empty when nobody on the course can assess them. */
  teachers: ReminderTeacher[];
};

export type ReminderPlan = {
  /** Learner by learner, course after course: what the One Click Reminder page lists. */
  waiting: WaitingLearner[];
  targets: ReminderTarget[];
  /** Courses where learners are still unassessed but no teacher can assess them. */
  unassigned: { courseId: string; title: string; count: number }[];
  /** Everyone still waiting for an assessment, counted once however many teachers are asked. */
  learnersPending: number;
};

export function planTeacherReminders(courses: ReminderCourse[], teachers: Map<string, ReminderTeacher>): ReminderPlan {
  const byTeacher = new Map<string, ReminderTarget>();
  const unassigned: ReminderPlan["unassigned"] = [];
  const waiting: WaitingLearner[] = [];
  let learnersPending = 0;

  for (const course of courses) {
    const assigned = new Set(course.teacherUserIds.filter((id) => teachers.has(id)));
    const owners = new Set(course.classroomOwnerIds);
    const seeAll = [...assigned].filter((id) => !owners.has(id));
    let nobody = 0;

    for (const learner of course.learners) {
      if (learner.assessed) continue;
      learnersPending += 1;
      const responsible = learner.classroomTeacherUserId && assigned.has(learner.classroomTeacherUserId) ? [learner.classroomTeacherUserId] : seeAll;
      waiting.push({
        enrollmentId: learner.enrollmentId, courseId: course.id, courseTitle: course.title, name: learner.name, employeeCode: learner.employeeCode,
        classroomName: learner.classroomName, enrolledAt: learner.enrolledAt, teachers: responsible.map((id) => teachers.get(id)!),
      });
      if (!responsible.length) { nobody += 1; continue; }
      for (const userId of responsible) {
        const target = byTeacher.get(userId) ?? { teacher: teachers.get(userId)!, courses: [] };
        let entry = target.courses.find((item) => item.id === course.id);
        if (!entry) { entry = { id: course.id, title: course.title, learners: [] }; target.courses.push(entry); }
        entry.learners.push({ name: learner.name, employeeCode: learner.employeeCode });
        byTeacher.set(userId, target);
      }
    }
    if (nobody) unassigned.push({ courseId: course.id, title: course.title, count: nobody });
  }

  const targets = [...byTeacher.values()].sort((a, b) => a.teacher.name.localeCompare(b.teacher.name));
  return { targets, unassigned, learnersPending, waiting };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** Names listed in one e-mail, per course, before "and N more". */
export const NAMES_SHOWN = 15;

function namesLine(learners: { name: string; employeeCode: string }[]) {
  const shown = learners.slice(0, NAMES_SHOWN).map((learner) => `${learner.name} (${learner.employeeCode})`);
  const rest = learners.length - shown.length;
  return `${shown.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
}

/** The reminder one teacher receives, covering every course on which they still owe assessments. */
export function teacherReminderMessage(target: ReminderTarget, appUrl: string) {
  const base = appUrl.replace(/\/$/, "");
  const total = target.courses.reduce((sum, course) => sum + course.learners.length, 0);
  const subject = `RDC Learning reminder: Teacher assessment pending for ${total} learner${total === 1 ? "" : "s"}`;
  const link = (courseId: string) => `${base}/teacher/courses/${courseId}#teacher-assessment`;

  const text = [
    `Dear ${target.teacher.name},`,
    "",
    "This is a reminder to submit your Teacher assessment for the learners below. Each needs a score out of 100 and your comments; it counts towards the learner's course result and certificate.",
    "",
    ...target.courses.flatMap((course) => [
      `${course.title}: ${course.learners.length} learner${course.learners.length === 1 ? "" : "s"} still to assess`,
      namesLine(course.learners),
      `Open it here: ${link(course.id)}`,
      "",
    ]),
    "Regards,",
    "RDC Learning",
  ].join("\n");

  const html = `<p>Dear ${escapeHtml(target.teacher.name)},</p>`
    + "<p>This is a reminder to submit your Teacher assessment for the learners below. Each needs a score out of 100 and your comments; it counts towards the learner&#39;s course result and certificate.</p>"
    + target.courses.map((course) => `<p><strong>${escapeHtml(course.title)}</strong>: ${course.learners.length} learner${course.learners.length === 1 ? "" : "s"} still to assess<br/>${escapeHtml(namesLine(course.learners))}<br/><a href="${link(course.id)}">Open the Teacher assessment</a></p>`).join("")
    + "<p>Regards,<br/>RDC Learning</p>";
  return { subject, text, html };
}

/** A reminder that went out, as the activity log keeps it. `learnerOf` is set when it was about one learner only. */
export type SentReminder = { at: Date; courseId: string | null; learnerOf: string | null; teacherIds: string[] | null };

/** When this learner's teacher was last reminded about them, or null. A bulk reminder counts only if it was sent after they joined, to one of their teachers. */
export function lastReminded(learner: WaitingLearner, sent: SentReminder[]): Date | null {
  let latest: Date | null = null;
  for (const item of sent) {
    const about = item.learnerOf
      ? item.learnerOf === learner.enrollmentId
      : (item.courseId === null || item.courseId === learner.courseId) && item.at >= learner.enrolledAt
        && learner.teachers.length > 0 && (item.teacherIds === null || learner.teachers.some((teacher) => item.teacherIds!.includes(teacher.userId)));
    if (about && (!latest || item.at > latest)) latest = item.at;
  }
  return latest;
}
