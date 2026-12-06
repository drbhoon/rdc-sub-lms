/**
 * The rules of the monthly trainee reports (Operations and Sales), as plain functions with no database in them, so
 * they can be tested and shared by the pages, the routes, the e-mails and the worker.
 */

export const TRACKS = ["ops", "sales"] as const;
export type Track = (typeof TRACKS)[number];
export const isTrack = (value: unknown): value is Track => typeof value === "string" && (TRACKS as readonly string[]).includes(value);

export const TRACK_NAME: Record<Track, string> = { ops: "Operations", sales: "Sales" };
/** The nav and page names HR uses. */
export const TRACK_MENU: Record<Track, string> = { ops: "Operational Trainee Report", sales: "Sales Trainee Report" };
export const TRACK_TITLE: Record<Track, string> = {
  ops: "Trainee Report Assessment - Operations",
  sales: "Trainee Report Assessment - Sales",
};

export const RATING_LABEL: Record<number, string> = { 5: "Excellent", 4: "Good", 3: "Average", 2: "Weak", 1: "Poor" };

export const MAX_POINTS = 30;
/** A section with fewer words than this earns nothing, whatever the model says. */
export const MIN_SECTION_WORDS = 10;

export const CYCLE_STATUS: Record<string, { label: string; tone: "blue" | "purple" | "amber" }> = {
  collecting: { label: "Collecting reports", tone: "blue" },
  evaluating: { label: "AI evaluating…", tone: "purple" },
  reviewing: { label: "With supervisors", tone: "amber" },
};

export const ACCEPTED_TYPES: Record<string, string> = {
  "application/pdf": "PDF",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word",
  "text/plain": "Text",
  "image/png": "Image",
  "image/jpeg": "Image",
  "image/webp": "Image",
};
export const MAX_FILE_BYTES = 15 * 1024 * 1024;
export const MAX_FILE_MB = 15;
export const ACCEPT_ATTRIBUTE = ".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp";

const EXTENSION_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/** What a file with this name and browser-reported type is, or null when it is not one we read. */
export function acceptedMime(fileName: string, reportedMime: string): string | null {
  if (ACCEPTED_TYPES[reportedMime]) return reportedMime;
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_TYPES[extension] ?? null;
}

/** "2026-10-15" → the last moment of that day in India. */
export function endOfDayIst(value: unknown): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""))) return null;
  const date = new Date(`${value}T23:59:59.999+05:30`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The calendar date (YYYY-MM-DD) of a moment in India, for date inputs. */
export function istYmd(value: Date | string | number | null | undefined): string {
  if (!value) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Today plus n days, as YYYY-MM-DD in India. */
export const istYmdIn = (days: number, now = Date.now()) => istYmd(now + days * 86_400_000);

/** "September 2026" for the month just finished: what the reports usually cover. */
export function lastMonthLabel(now = new Date()): string {
  const [year, month] = istYmd(now).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 2, 1));
  return date.toLocaleDateString("en-IN", { timeZone: "UTC", month: "long", year: "numeric" });
}

type DeadlineSource = { reopenUntil: Date | string | null };
type CycleDates = { submitBy: Date | string };

/** The moment this trainee's upload closes: the cycle's date, or a later reopen. */
export function uploadDeadline(assignment: DeadlineSource, cycle: CycleDates): Date {
  const base = new Date(cycle.submitBy);
  const reopen = assignment.reopenUntil ? new Date(assignment.reopenUntil) : null;
  return reopen && reopen > base ? reopen : base;
}

export const canUpload = (assignment: DeadlineSource, cycle: CycleDates, now = new Date()) => now <= uploadDeadline(assignment, cycle);

/** Supervisors can rate while the cycle is with them and their date has not passed. */
export const canReview = (cycle: { status: string; reviewBy: Date | string }, now = new Date()) => cycle.status === "reviewing" && now <= new Date(cycle.reviewBy);

export type FlagOther = {
  assignment_id: string;
  cycle_id: string;
  trainee_code: string;
  trainee_name: string;
  period_label: string;
  same_cycle: boolean;
};
export type ReportFlag = {
  kind: "copy" | "repeat";
  severity: "high" | "medium";
  share: number;
  longest_run_words: number;
  verdict: string;
  explanation: string;
  passages: { words: number; text: string }[];
  other: FlagOther;
};

/** "62% matches Ravi Kumar (A01234)": one line per flag. */
export function flagLine(flag: Pick<ReportFlag, "kind" | "share" | "other">): string {
  const who = flag.kind === "repeat"
    ? `repeats own ${flag.other.period_label} report`
    : `matches ${flag.other.trainee_name} (${flag.other.trainee_code})${flag.other.same_cycle ? "" : `, ${flag.other.period_label}`}`;
  return `${flag.share}% ${who}`;
}

/** The flags in one cell, for the Excel summary. */
export const flagSummary = (flags: ReportFlag[]) =>
  (flags ?? []).map((flag) => `${flag.kind === "repeat" ? "Repeat" : "Copy"} ${flag.severity.toUpperCase()}: ${flagLine(flag)}`).join("; ");

/** What a supervisor's rating form needs to be valid. */
export function checkRating(rating: unknown, comments: unknown): { rating: number; comments: string } | { error: string } {
  const value = Number(rating);
  if (!Number.isInteger(value) || value < 1 || value > 5) return { error: "Choose a rating from 1 to 5." };
  const text = String(comments ?? "").trim().slice(0, 4000);
  if (!text) return { error: "Please add your comments." };
  return { rating: value, comments: text };
}

const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
export const isEmail = (value: unknown): value is string => typeof value === "string" && EMAIL.test(value);
