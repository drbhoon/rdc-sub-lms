import { IST_TIME_ZONE } from "./ist";

/**
 * The live (instructor-led) sessions of a course, told in plain sentences for the body of an e-mail, so a learner
 * reads the date, the time and the Meet link without opening the course page. Used by the enrolment and reminder
 * e-mails; the session invitation (ilt-mail.ts) carries the same facts with a calendar entry.
 *
 * No database in this file (so it can be tested): ilt-upcoming.ts reads the sessions.
 */

export type NarratedSession = {
  title: string; startsAt: Date; durationMinutes: number; meetUrl: string; instructorName: string | null; notes: string | null;
};

/** One paragraph of the story. A paragraph with a url is shown as "label: link" and the link is clickable in HTML. */
export type Paragraph = { text: string; url?: string };

const MAX_SESSIONS = 10;

function parts(date: Date, options: Intl.DateTimeFormatOptions) {
  const out: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-GB", { timeZone: IST_TIME_ZONE, ...options }).formatToParts(date)) out[part.type] = part.value;
  return out;
}

/** "Monday, 14 December 2026", the calendar day in India. */
export function narratedDate(date: Date): string {
  const p = parts(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return `${p.weekday}, ${p.day} ${p.month} ${p.year}`;
}

/** "10:00 am", India time. */
export function narratedTime(date: Date): string {
  const p = parts(date, { hour: "numeric", minute: "2-digit", hour12: true });
  return `${p.hour}:${p.minute} ${String(p.dayPeriod).toLowerCase()}`;
}

function minutesText(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} hour${hours === 1 ? "" : "s"}${rest ? ` ${rest} minutes` : ""}`;
}

/** The sentence about when one session is held. */
export function whenSentence(session: NarratedSession): string {
  const end = new Date(session.startsAt.getTime() + session.durationMinutes * 60_000);
  const sameDay = narratedDate(end) === narratedDate(session.startsAt);
  const until = sameDay ? narratedTime(end) : `${narratedDate(end)}, ${narratedTime(end)}`;
  return `on ${narratedDate(session.startsAt)}, from ${narratedTime(session.startsAt)} to ${until} IST (${minutesText(session.durationMinutes)})`;
}

/**
 * The paragraphs that tell a learner about the sessions of their course. Empty when there are none, so a course
 * without live sessions gets the e-mail it always did.
 */
export function sessionNarration(sessions: NarratedSession[]): Paragraph[] {
  const list = sessions.slice(0, MAX_SESSIONS);
  if (!list.length) return [];
  const out: Paragraph[] = [];
  if (list.length === 1) {
    const s = list[0];
    out.push({ text: `This course includes a live, instructor-led training session on Google Meet. "${s.title}" is scheduled ${whenSentence(s)}.${s.instructorName ? ` It will be conducted by ${s.instructorName}.` : ""}` });
    out.push({ text: "Join on Google Meet", url: s.meetUrl });
    if (s.notes) out.push({ text: `Note: ${s.notes}` });
  } else {
    out.push({ text: `This course includes ${list.length} live, instructor-led training sessions on Google Meet.` });
    list.forEach((s, index) => {
      out.push({ text: `Session ${index + 1}: "${s.title}" is scheduled ${whenSentence(s)}.${s.instructorName ? ` It will be conducted by ${s.instructorName}.` : ""}` });
      out.push({ text: `Join session ${index + 1} on Google Meet`, url: s.meetUrl });
      if (s.notes) out.push({ text: `Note: ${s.notes}` });
    });
  }
  out.push({ text: "Please join on time with your own name showing. Attendance is confirmed by the instructor, and your assessment and feedback open from the course page." });
  return out;
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The paragraphs as plain-text lines and as HTML (empty strings when there is nothing to say). */
export function renderNarration(paragraphs: Paragraph[]): { text: string[]; html: string } {
  return {
    text: paragraphs.map((p) => (p.url ? `${p.text}: ${p.url}` : p.text)),
    html: paragraphs.map((p) => p.url
      ? `<p>${escapeHtml(p.text)}: <a href="${escapeHtml(p.url)}">${escapeHtml(p.url)}</a></p>`
      : `<p>${escapeHtml(p.text)}</p>`).join(""),
  };
}
