/**
 * The Activity History: what staff did, and who did it, for the last seven days.
 *
 * Pure of the database so the wording can be tested. The rows come from AuditLog (lib/audit.ts), which writes a
 * person's name and e-mail and a label for what was acted on at the moment of the action, because the employee who was
 * deleted or the admin who has since left cannot be looked up afterwards. Rows older than a week are deleted
 * (pruneActivityLog), which is what keeps the table small.
 */

export const ACTIVITY_DAYS = 7;

/** The oldest moment still kept. */
export function activityCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - ACTIVITY_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Entries that are not something staff did: sign-ins, learners adding their own photo or reel, and the system
 * submitting a timed-out test. They are still recorded where something reads them, but the history leaves them out.
 */
export const NOT_STAFF_ACTIONS = [
  "SIGNED_IN_FROM_PORTAL",
  "PHOTO_ADDED",
  "PHOTO_CHANGED",
  "STAFF_REEL_UPLOADED",
  "STAFF_REEL_REMOVED",
  "AI_COURSE_USAGE",
  "ASSESSMENT_AUTO_SUBMITTED",
  "KAUSHAL_SET_A_AUTO_SUBMITTED",
  "KAUSHAL_SET_B_AUTO_SUBMITTED",
  "PROCTOR_PHOTO_ADDED",
];

const LABELS: Record<string, string> = {
  EMPLOYEE_CREATED: "Added an employee",
  EMPLOYEE_DELETED: "Deleted an employee",
  EMPLOYEE_ARCHIVED: "Archived an employee",
  EMPLOYEE_RESTORED: "Restored an employee",
  EMPLOYEES_IMPORTED: "Imported employees from a file",
  EMPLOYEES_IMPORTED_FROM_MASTER: "Synced employees with the master",
  EMPLOYEES_SYNCED_FROM_MASTER: "Nightly employee sync with the master",
  EMPLOYEES_DUPLICATES_ARCHIVED: "Archived duplicate employees",
  EMPLOYEES_DUPLICATES_REMOVED: "Removed duplicate employees",
  EMPLOYEES_BULK_ARCHIVED: "Archived several employees",
  EMPLOYEE_ENROLLED_IN_COURSES: "Enrolled an employee in courses",
  EMPLOYEES_ENROLLED: "Enrolled employees in a course",
  COURSE_ROSTER_ENROLLED: "Enrolled learners from a roster file",
  LEARNERS_UNENROLLED: "Removed learners from a course",
  TEACHER_ROLE_GRANTED: "Made someone a teacher",
  USER_ROLES_UPDATED: "Changed a person's roles",
  COURSE_CREATED: "Created a course",
  COURSE_UPDATED: "Changed course details",
  COURSE_DELETED: "Deleted a course",
  COURSE_ACTIVATED: "Reactivated a course",
  COURSE_INACTIVATED: "Made a course inactive",
  COURSE_PUBLISHED: "Published a course",
  COURSE_DRAFT: "Moved a course back to draft",
  COURSE_ARCHIVED: "Archived a course",
  COURSE_TEACHERS_UPDATED: "Changed a course's teachers",
  COURSE_GRADING_SAVED: "Saved how a course result is made up",
  COURSE_KAUSHAL_TYPE_SET: "Set a course's Kaushal type",
  CONTENT_UPLOADED: "Uploaded course content",
  CONTENT_APPROVED: "Approved course content",
  CONTENT_REJECTED: "Rejected course content",
  CONTENT_RETRIED: "Retried processing course content",
  CONTENT_DELETED: "Deleted course content",
  LESSON_EDITED: "Edited a lesson",
  CLASSROOM_CREATED: "Created a classroom",
  CLASSROOM_UPDATED: "Changed a classroom",
  CLASSROOM_DELETED: "Deleted a classroom",
  CLASSROOM_LEARNERS_ASSIGNED: "Moved learners into a classroom",
  CLASSROOMS_IMPORTED: "Imported classrooms from a file",
  ASSESSMENT_UPLOADED: "Uploaded a quiz",
  ASSESSMENT_ACTIVE: "Switched a quiz on",
  ASSESSMENT_INACTIVE: "Took a quiz offline",
  FINAL_ASSESSMENT_BUILT: "Built the final assessment",
  FINAL_SCHEDULED: "Scheduled the final assessment",
  FINAL_SCHEDULE_CLEARED: "Cleared a final assessment schedule",
  FINAL_ATTEMPT_ALLOWED: "Let a learner start or retake the final",
  FEEDBACK_TEMPLATE_UPLOADED: "Uploaded a feedback form",
  FEEDBACK_FORM_RESTORED: "Restored a feedback form",
  FEEDBACK_FORM_ARCHIVED: "Archived a feedback form",
  TEACHER_EVALUATION_SAVED: "Saved a teacher assessment",
  TEACHER_ASSESSMENT_REMINDERS_SENT: "Sent reminders to teachers for the Teacher assessment",
  TEACHER_ASSESSMENT_LEARNER_REMINDER_SENT: "Reminded a learner's teacher about the Teacher assessment",
  ENROLMENT_REQUESTED: "Asked to be enrolled on a course",
  GAMIFICATION_SETTINGS_SAVED: "Changed the points, badges and levels settings",
  ENROLMENT_REQUESTS_APPROVED: "Approved enrolment requests",
  ENROLMENT_REQUEST_DECLINED: "Declined an enrolment request",
  TEACHER_ADDED_AS_TESTER: "Added a teacher to test a course",
  TEACHER_TESTER_REMOVED: "Took a teacher off a course they were testing",
  COURSE_QUESTION_ANSWERED: "Answered a learner's question",
  CERTIFICATE_DOWNLOADED_BY_ADMIN: "Downloaded a learner's certificate",
  KAUSHAL_CERTIFICATE_DOWNLOADED_BY_ADMIN: "Downloaded a Kaushal certificate",
  KAUSHAL_BANK_UPLOADED: "Uploaded a Kaushal question bank",
  KAUSHAL_SET_B_BANK_UPLOADED: "Uploaded the Kaushal Set B bank",
  KAUSHAL_SET_B_BANK_REMOVED: "Removed the Kaushal Set B bank",
  KAUSHAL_RETEST_ALLOWED: "Allowed a Kaushal retest",
  KAUSHAL_REEVALUATED: "Re-scored a Kaushal test",
  KAUSHAL_SITTING_SCHEDULED: "Scheduled a Kaushal sitting",
  KAUSHAL_SITTING_CANCELLED: "Cancelled a Kaushal sitting",
  KAUSHAL_SITTING_RELEASED: "Released a Kaushal sitting",
  ILT_SESSION_CREATED: "Created a live session",
  ILT_SESSION_UPDATED: "Changed a live session",
  ILT_SESSION_CANCELLED: "Cancelled a live session",
  ILT_INVITATIONS_SENT: "Sent live session invitations",
  ILT_ATTENDANCE_MARKED: "Marked live session attendance",
  SCORM_ATTEMPTS_RESET: "Reset a learner's SCORM attempts",
  REEL_ADDED: "Added a reel",
  REEL_DELETED: "Deleted a reel",
  REEL_SHOWN: "Showed a reel to learners",
  REEL_HIDDEN: "Hid a reel from learners",
  YOUTUBE_ADDED: "Added a YouTube lesson",
  STAFF_REEL_APPROVED: "Approved a staff reel",
  STAFF_REEL_REJECTED: "Rejected a staff reel",
  STAFF_REEL_RATED: "Rated a staff reel",
  PHOTO_CHANGE_ALLOWED: "Allowed someone to change their photo",
  PHOTO_CLEARER_ASKED: "Asked for a clearer photo",
  PHOTO_CHANGE_WITHDRAWN: "Withdrew permission to change a photo",
  VIEW_AS_LEARNER_STARTED: "Started viewing as a learner",
  VIEW_AS_LEARNER_ENDED: "Stopped viewing as a learner",
  LEARNER_ACTIVITY_VIEWED: "Opened a learner's activity",
  AI_COURSE_CREATED: "Started an AI-made course",
  AI_COURSE_FINISHED: "Finished an AI-made course",
  TRAINEE_REPORT_CYCLE_CREATED: "Created a trainee report cycle",
  TRAINEE_REPORT_CYCLE_CHANGED: "Changed a trainee report cycle",
  TRAINEE_REPORT_CYCLE_DELETED: "Deleted a trainee report cycle",
  TRAINEE_REPORT_TRAINEES_ADDED: "Added trainees to a report cycle",
  TRAINEE_REPORT_TRAINEE_REMOVED: "Removed a trainee from a report cycle",
  TRAINEE_REPORT_EVALUATED: "Evaluated a trainee report cycle",
  TRAINEE_REPORT_TRAINEES_REMINDED: "Reminded trainees to upload reports",
  TRAINEE_REPORT_SUPERVISORS_REMINDED: "Reminded supervisors to rate reports",
  TRAINEE_REPORT_SUPERVISOR_REMINDED: "Reminded one supervisor",
  TRAINEE_REPORT_RESULTS_SENT: "Sent trainee report results",
  TRAINEE_REPORT_SUPERVISOR_CHANGED: "Changed a trainee's supervisor",
  TRAINEE_REPORT_HR_SPOC_CHANGED: "Changed a trainee's HR contact",
  TRAINEE_REPORT_UPLOADED_BY_HR: "Uploaded a trainee's report for them",
  TRAINEE_REPORT_REOPENED: "Reopened a trainee's report",
  TRAINEE_REPORT_INVITE_RESENT: "Re-sent a trainee's upload link",
  TRAINEE_REPORT_RE_EVALUATED: "Re-evaluated a trainee's report",
  PROCTORING_ON: "Switched proctoring on for a test",
  PROCTORING_OFF: "Switched proctoring off for a test",
  PROCTOR_PHOTO_APPROVED: "Approved a test photo",
  PROCTOR_PHOTO_REJECTED: "Rejected a test photo",
  PROCTOR_THRESHOLD_SET: "Changed the proctoring limit",
  PROCTOR_STOPPING_ON: "Switched on stopping tests for violations",
  PROCTOR_STOPPING_OFF: "Switched proctoring back to watch only",
  TEST_STOPPED: "Test stopped by proctoring",
  STOPPED_TEST_RETAKE: "Allowed a retake of a stopped test",
  STOPPED_TEST_ACCEPTED: "Accepted the answers of a stopped test",
};

/** "EMPLOYEE_DELETED" read as a sentence when there is no hand-written label. */
function plain(code: string): string {
  const words = code.toLowerCase().replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function actionLabel(action: string): string {
  return LABELS[action] ?? plain(action);
}

export type ActivityRow = {
  action: string;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  metadata: unknown;
};

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Who did it: the name and e-mail written at the time, or a plain note when there is no person (the system) or they are gone. */
export function actorText(row: Pick<ActivityRow, "actorUserId" | "actorName" | "actorEmail">): { name: string; email: string | null } {
  if (row.actorName && row.actorEmail) return { name: row.actorName, email: row.actorEmail };
  if (row.actorEmail) return { name: row.actorEmail, email: null };
  if (row.actorName) return { name: row.actorName, email: null };
  return { name: row.actorUserId ? "A person whose account was later removed" : "The system (automatic)", email: null };
}

/** The first of these a row's details carry, used to say what was acted on when it could not be named at the time. */
const NAME_KEYS = ["name", "title", "fileName", "trainee", "employee", "learner"];

/** What was acted on, in words, or null when nothing can be said. */
export function targetText(row: Pick<ActivityRow, "entityLabel" | "metadata">): string | null {
  if (row.entityLabel) return row.entityLabel;
  if (!isRecord(row.metadata)) return null;
  const meta = row.metadata;
  for (const key of NAME_KEYS) {
    const value = meta[key];
    if (typeof value === "string" && value.trim()) {
      const code = typeof meta.employeeCode === "string" ? ` (${meta.employeeCode})` : "";
      return `${value}${code}`;
    }
  }
  if (typeof meta.employeeCode === "string") return meta.employeeCode;
  return null;
}

const SHOWN_LENGTH = 220;
// Details that only repeat what the row already says.
const SKIPPED_KEYS = new Set(["name", "title", "fileName", "trainee", "employeeCode"]);
/** Database ids that are shown as what they stand for, when the page has looked them up. */
const LOOKED_UP: Record<string, string> = { courseId: "course", classroomId: "classroom" };

/** One detail of an entry. `items` is the full list behind a list of people or things; `text` is what shows without opening it. */
export type ActivityDetail = { label: string; text: string; items?: string[] };

/** Names shown before a list has to be opened. */
export const NAMES_IN_LIST = 3;

const words = (key: string) => key.replace(/([A-Z])/g, " $1").toLowerCase();
const plainValue = (value: unknown) => (typeof value === "boolean" ? (value ? "yes" : "no") : String(value));

/** One person or thing of a list: its name (and code), and in the opened list whatever else was saved about it. */
function itemName(item: unknown): string | null {
  if (typeof item === "string" && item.trim()) return item;
  if (!isRecord(item) || typeof item.name !== "string") return null;
  const code = typeof item.employeeCode === "string" ? ` (${item.employeeCode})` : "";
  return `${item.name}${code}${item.teacherPreview === true ? " (Teacher)" : ""}`;
}

function itemFull(item: unknown): string {
  const name = itemName(item)!;
  if (!isRecord(item)) return name;
  const rest = Object.entries(item).flatMap(([key, value]) =>
    ["name", "employeeCode", "teacherPreview"].includes(key) || key.endsWith("Id") || value === null || value === undefined || value === "" ? []
      : [`${words(key)}: ${plainValue(value).toLowerCase().replaceAll("_", " ")}`]);
  return rest.length ? `${name} - ${rest.join(", ")}` : name;
}

/**
 * The rest of an entry's details, ready for the page: people and things by name with the whole list to open, plain facts
 * as they are, and ids only when `lookup` can say what they stand for (an id means nothing to a reader).
 */
export function activityDetails(metadata: unknown, lookup: Map<string, string> = new Map()): ActivityDetail[] {
  if (!isRecord(metadata)) return [];
  const listSizes = new Set(Object.values(metadata).flatMap((value) => (Array.isArray(value) ? [value.length] : [])));
  const details: ActivityDetail[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    if (SKIPPED_KEYS.has(key) || value === null || value === undefined || value === "") continue;
    if (LOOKED_UP[key]) {
      const known = lookup.get(String(value));
      if (known) details.push({ label: LOOKED_UP[key], text: known });
      continue;
    }
    if (key.endsWith("Id") || key.endsWith("Ids")) continue;
    // "count: 3" beside the three names says nothing new.
    if (key === "count" && typeof value === "number" && listSizes.has(value)) continue;
    const label = words(key);
    if (Array.isArray(value)) {
      if (!value.length) continue;
      const names = value.map(itemName);
      if (names.some((name) => name === null)) { details.push({ label, text: String(value.length) }); continue; }
      const rest = names.length - NAMES_IN_LIST;
      const items = value.map(itemFull);
      details.push({
        label: names.length > 1 ? `${label} (${names.length})` : label,
        text: `${names.slice(0, NAMES_IN_LIST).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`,
        // Opened only when there is more to read than already shows.
        ...(rest > 0 || items.some((item, index) => item !== names[index]) ? { items } : {}),
      });
    } else if (isRecord(value)) {
      const size = Object.keys(value).length;
      details.push({ label, text: `${size} item${size === 1 ? "" : "s"}` });
    } else {
      const text = plainValue(value);
      details.push({ label, text: text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH - 1)}…` : text });
    }
  }
  return details;
}

/** Everything an entry's details say, for the search box: every name in a list, not only the ones that show. */
export function detailsSearchText(details: ActivityDetail[]): string {
  return details.map((detail) => `${detail.label} ${detail.items?.join(" ") ?? detail.text}`).join(" ");
}

/**
 * Entries written before enrolments saved the names: how far before the entry its enrolments were made. The names are
 * then read back from the enrolments themselves (lib/activity-names).
 */
export const ENROLMENT_WINDOW_SECONDS: Record<string, number> = { EMPLOYEES_ENROLLED: 10, COURSE_ROSTER_ENROLLED: 120 };
