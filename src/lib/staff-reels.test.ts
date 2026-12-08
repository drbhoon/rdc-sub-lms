import { describe, expect, it } from "vitest";
import { likeMilestones, mp4DurationSeconds, parseRating, staffReelLengthOk, staffReelMonth, STAFF_REEL_RULES } from "./staff-reels";

function box(type: string, body: number[]): number[] {
  const size = 8 + body.length;
  return [(size >>> 24) & 255, (size >>> 16) & 255, (size >>> 8) & 255, size & 255, ...[...type].map((c) => c.charCodeAt(0)), ...body];
}
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** A minimal MP4: ftyp, an mdat, and moov/mvhd (version 0) at the END, as some phones write it. */
function mp4(seconds: number, timescale = 1000): Uint8Array {
  const mvhd = box("mvhd", [0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(timescale), ...u32(Math.round(seconds * timescale)), ...new Array(80).fill(0)]);
  return Uint8Array.from([...box("ftyp", [...[..."isom"].map((c) => c.charCodeAt(0)), ...u32(0)]), ...box("mdat", new Array(50).fill(7)), ...box("moov", mvhd)]);
}

describe("mp4DurationSeconds", () => {
  it("reads the length from the header, wherever moov sits", () => {
    expect(mp4DurationSeconds(mp4(12.5))).toBeCloseTo(12.5, 3);
    expect(mp4DurationSeconds(mp4(29, 600))).toBeCloseTo(29, 3);
  });

  it("reads a version 1 header (64-bit length)", () => {
    const body = [1, 0, 0, 0, ...new Array(8).fill(0), ...new Array(8).fill(0), ...u32(1000), ...u32(0), ...u32(45000), ...new Array(60).fill(0)];
    const bytes = Uint8Array.from([...box("ftyp", [105, 115, 111, 109, 0, 0, 0, 0]), ...box("moov", box("mvhd", body))]);
    expect(mp4DurationSeconds(bytes)).toBeCloseTo(45, 3);
  });

  it("returns null for something that is not an MP4 or has no length", () => {
    expect(mp4DurationSeconds(new Uint8Array(40))).toBeNull();
    expect(mp4DurationSeconds(Uint8Array.from(box("ftyp", [1, 2, 3, 4, 5, 6, 7, 8])))).toBeNull();
    expect(mp4DurationSeconds(new Uint8Array(0))).toBeNull();
  });
});

describe("staff reel rules", () => {
  it("allows one minute, with a hair of give, and nothing longer", () => {
    expect(staffReelLengthOk(45)).toBe(true);
    expect(staffReelLengthOk(60)).toBe(true);
    expect(staffReelLengthOk(60.04)).toBe(true);
    expect(staffReelLengthOk(61)).toBe(false);
    expect(staffReelLengthOk(0)).toBe(false);
    expect(staffReelLengthOk(Number.NaN)).toBe(false);
  });

  it("accepts a rating of 1 to 10 only", () => {
    expect(parseRating("7")).toBe(7);
    expect(parseRating("10")).toBe(10);
    for (const bad of ["0", "11", "", "x", "7.5", "-1", null, undefined]) expect(parseRating(bad)).toBeNull();
  });

  it("owes one Star for each 100 likes", () => {
    expect(likeMilestones(99)).toEqual([]);
    expect(likeMilestones(100)).toEqual([1]);
    expect(likeMilestones(250)).toEqual([1, 2]);
    expect(likeMilestones(-5)).toEqual([]);
  });

  it("counts the month in India time", () => {
    expect(staffReelMonth(new Date("2026-11-30T18:29:00Z"))).toBe("2026-11");
    expect(staffReelMonth(new Date("2026-11-30T18:30:00Z"))).toBe("2026-12");
  });

  it("never mentions the rating to the person uploading", () => {
    expect(STAFF_REEL_RULES.join(" ")).not.toMatch(/rating|rate|score/i);
  });
});
