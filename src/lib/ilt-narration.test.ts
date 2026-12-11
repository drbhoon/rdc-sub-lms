import { describe, expect, it } from "vitest";
import { narratedDate, narratedTime, renderNarration, sessionNarration, whenSentence, type NarratedSession } from "./ilt-narration";

// 10:00 am in India on Monday 14 December 2026 is 04:30 UTC.
const session = (over: Partial<NarratedSession> = {}): NarratedSession => ({
  title: "Batching Plant Basics", startsAt: new Date("2026-12-14T04:30:00Z"), durationMinutes: 90,
  meetUrl: "https://meet.google.com/abc-defg-hij", instructorName: "Ravi Kumar", notes: null, ...over,
});

describe("narrated date and time", () => {
  it("reads in India time, not UTC", () => {
    expect(narratedDate(new Date("2026-12-14T04:30:00Z"))).toBe("Monday, 14 December 2026");
    expect(narratedTime(new Date("2026-12-14T04:30:00Z"))).toBe("10:00 am");
    // 9 pm IST on the 14th is 15:30 UTC: still the 14th. 1 am IST on the 15th is 19:30 UTC on the 14th.
    expect(narratedDate(new Date("2026-12-14T19:30:00Z"))).toBe("Tuesday, 15 December 2026");
    expect(narratedTime(new Date("2026-12-14T19:30:00Z"))).toBe("1:00 am");
    expect(narratedTime(new Date("2026-12-14T09:30:00Z"))).toBe("3:00 pm");
  });
});

describe("whenSentence", () => {
  it("gives the day, the start and end, and the length", () => {
    expect(whenSentence(session())).toBe("on Monday, 14 December 2026, from 10:00 am to 11:30 am IST (1 hour 30 minutes)");
    expect(whenSentence(session({ durationMinutes: 60 }))).toContain("(1 hour)");
    expect(whenSentence(session({ durationMinutes: 45 }))).toContain("(45 minutes)");
  });

  it("names the end day when a session runs past midnight", () => {
    const late = session({ startsAt: new Date("2026-12-14T17:30:00Z"), durationMinutes: 120 });
    expect(whenSentence(late)).toBe("on Monday, 14 December 2026, from 11:00 pm to Tuesday, 15 December 2026, 1:00 am IST (2 hours)");
  });
});

describe("sessionNarration", () => {
  it("says nothing for a course without sessions", () => {
    expect(sessionNarration([])).toEqual([]);
    expect(renderNarration([])).toEqual({ text: [], html: "" });
  });

  it("tells one session as a story with the date, time, instructor and link", () => {
    const { text } = renderNarration(sessionNarration([session({ notes: "Bring your safety shoes." })]));
    const body = text.join("\n");
    expect(body).toContain('"Batching Plant Basics" is scheduled on Monday, 14 December 2026, from 10:00 am to 11:30 am IST');
    expect(body).toContain("It will be conducted by Ravi Kumar.");
    expect(body).toContain("Join on Google Meet: https://meet.google.com/abc-defg-hij");
    expect(body).toContain("Note: Bring your safety shoes.");
    expect(body).toContain("Attendance is confirmed by the instructor");
  });

  it("leaves out the instructor and note when there are none", () => {
    const body = renderNarration(sessionNarration([session({ instructorName: null })])).text.join("\n");
    expect(body).not.toContain("conducted by");
    expect(body).not.toContain("Note:");
  });

  it("numbers several sessions, each with its own link", () => {
    const second = session({ title: "Part 2", startsAt: new Date("2026-12-15T04:30:00Z"), meetUrl: "https://meet.google.com/xyz-abcd-efg" });
    const body = renderNarration(sessionNarration([session(), second])).text.join("\n");
    expect(body).toContain("includes 2 live, instructor-led training sessions");
    expect(body).toContain('Session 1: "Batching Plant Basics"');
    expect(body).toContain('Session 2: "Part 2" is scheduled on Tuesday, 15 December 2026');
    expect(body).toContain("Join session 1 on Google Meet: https://meet.google.com/abc-defg-hij");
    expect(body).toContain("Join session 2 on Google Meet: https://meet.google.com/xyz-abcd-efg");
  });

  it("links the Meet address in HTML and escapes what people typed", () => {
    const html = renderNarration(sessionNarration([session({ title: 'A <b>"bold"</b> title', notes: "x & y" })])).html;
    expect(html).toContain('<a href="https://meet.google.com/abc-defg-hij">https://meet.google.com/abc-defg-hij</a>');
    expect(html).toContain("A &lt;b&gt;&quot;bold&quot;&lt;/b&gt; title");
    expect(html).toContain("Note: x &amp; y");
    expect(html).not.toContain("<b>");
  });
});
