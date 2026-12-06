import { describe, expect, test } from "vitest";
import { acceptedMime, canReview, canUpload, checkRating, endOfDayIst, istYmd, lastMonthLabel, uploadDeadline } from "./trainee-report-rules";

describe("dates", () => {
  test("a last date closes at the end of that day in India", () => {
    expect(endOfDayIst("2026-10-15")?.toISOString()).toBe("2026-10-15T18:29:59.999Z");
    expect(endOfDayIst("15/10/2026")).toBeNull();
    expect(endOfDayIst("")).toBeNull();
  });
  test("the calendar date is the Indian one, not the UTC one", () => {
    expect(istYmd(new Date("2026-10-15T20:00:00Z"))).toBe("2026-10-16");
  });
  test("the month just finished", () => {
    expect(lastMonthLabel(new Date("2026-10-03T06:00:00Z"))).toBe("September 2026");
    expect(lastMonthLabel(new Date("2027-01-02T06:00:00Z"))).toBe("December 2026");
  });
});

describe("who may upload and rate, and until when", () => {
  const cycle = { submitBy: new Date("2026-10-15T18:29:59.999Z"), reviewBy: new Date("2026-10-22T18:29:59.999Z"), status: "collecting" };
  test("a trainee may upload until the cycle's date", () => {
    expect(canUpload({ reopenUntil: null }, cycle, new Date("2026-10-15T18:00:00Z"))).toBe(true);
    expect(canUpload({ reopenUntil: null }, cycle, new Date("2026-10-16T00:00:00Z"))).toBe(false);
  });
  test("a reopened link runs to the later date, and an earlier reopen changes nothing", () => {
    const later = new Date("2026-10-20T18:29:59.999Z");
    expect(uploadDeadline({ reopenUntil: later }, cycle)).toEqual(later);
    expect(canUpload({ reopenUntil: later }, cycle, new Date("2026-10-19T00:00:00Z"))).toBe(true);
    expect(uploadDeadline({ reopenUntil: new Date("2026-10-01T00:00:00Z") }, cycle)).toEqual(cycle.submitBy);
  });
  test("supervisors rate only once the reports are with them, and not after their date", () => {
    expect(canReview({ ...cycle, status: "collecting" }, new Date("2026-10-17T00:00:00Z"))).toBe(false);
    expect(canReview({ ...cycle, status: "reviewing" }, new Date("2026-10-17T00:00:00Z"))).toBe(true);
    expect(canReview({ ...cycle, status: "reviewing" }, new Date("2026-10-23T00:00:00Z"))).toBe(false);
  });
});

describe("a rating", () => {
  test("needs 1 to 5 and comments", () => {
    expect(checkRating(4, " good work ")).toEqual({ rating: 4, comments: "good work" });
    expect(checkRating(0, "x")).toEqual({ error: "Choose a rating from 1 to 5." });
    expect(checkRating(3.5, "x")).toEqual({ error: "Choose a rating from 1 to 5." });
    expect(checkRating(3, "   ")).toEqual({ error: "Please add your comments." });
  });
});

describe("uploads", () => {
  test("a file is recognised by its type, or by its extension when the browser gives none", () => {
    expect(acceptedMime("a.pdf", "application/pdf")).toBe("application/pdf");
    expect(acceptedMime("scan.JPG", "")).toBe("image/jpeg");
    expect(acceptedMime("report.docx", "application/octet-stream")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(acceptedMime("macro.xlsm", "application/vnd.ms-excel")).toBeNull();
  });
});
