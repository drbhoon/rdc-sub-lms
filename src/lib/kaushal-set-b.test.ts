import { describe, expect, it } from "vitest";
import { BATCHING_SET_B, MATERIALS_SET_B, TECHNICAL_SET_B } from "./kaushal-set-b-bank";
import { builtInSetB, pickSetB, setBPool } from "./kaushal-set-b";
import { parseSetBRows } from "./kaushal-set-b-import";

// A fixed "random" so the draw is repeatable.
const seeded = () => { let x = 7; return () => { x = (x * 16807) % 2147483647; return x / 2147483647; }; };
const upload = (n: number, group?: (i: number) => number | undefined) =>
  Array.from({ length: n }, (_, i) => ({ text: `Uploaded question ${i + 1}`, group: group?.(i) }));

describe("pickSetB", () => {
  it("deals ten distinct questions from the built-in list when nothing is uploaded", () => {
    for (const [type, list] of [["kaushal_mm", MATERIALS_SET_B], ["kaushal_tech", TECHNICAL_SET_B], ["kaushal_batching", BATCHING_SET_B]] as const) {
      const dealt = pickSetB(type, seeded());
      expect(dealt).toHaveLength(10);
      expect(new Set(dealt).size).toBe(10);
      expect(dealt.every((text) => list.some((q) => q.text === text))).toBe(true);
    }
  });

  it("keeps Batching's 7 + 3 balance from the built-in list", () => {
    const dealt = pickSetB("kaushal_batching", seeded());
    const group = (text: string) => BATCHING_SET_B.find((q) => q.text === text)!.group;
    expect(dealt.filter((t) => group(t) === 1)).toHaveLength(7);
    expect(dealt.filter((t) => group(t) === 2)).toHaveLength(3);
  });

  it("deals from an uploaded bank instead of the built-in list", () => {
    const dealt = pickSetB("kaushal_mm", seeded(), upload(25));
    expect(dealt).toHaveLength(10);
    expect(dealt.every((text) => text.startsWith("Uploaded question"))).toBe(true);
  });

  it("keeps 7 + 3 for an uploaded Batching bank that has both groups", () => {
    const bank = upload(20, (i) => (i < 12 ? 1 : 2));
    const dealt = pickSetB("kaushal_batching", seeded(), bank);
    const group = (text: string) => bank.find((q) => q.text === text)!.group;
    expect(dealt.filter((t) => group(t) === 1)).toHaveLength(7);
    expect(dealt.filter((t) => group(t) === 2)).toHaveLength(3);
  });

  it("draws ten at random when an uploaded Batching bank has no groups, or too few in one", () => {
    expect(pickSetB("kaushal_batching", seeded(), upload(15))).toHaveLength(10);
    const lopsided = upload(15, (i) => (i < 14 ? 1 : 2)); // only one group-2 question: cannot give 3
    const dealt = pickSetB("kaushal_batching", seeded(), lopsided);
    expect(dealt).toHaveLength(10);
    expect(new Set(dealt).size).toBe(10);
  });

  it("falls back to the built-in list for an empty upload", () => {
    expect(setBPool("kaushal_tech", [])).toBe(builtInSetB("kaushal_tech"));
    expect(setBPool("kaushal_tech", null)).toBe(builtInSetB("kaushal_tech"));
    expect(setBPool("kaushal_tech", upload(12))).toHaveLength(12);
  });
});

describe("parseSetBRows", () => {
  const rows = (n: number, extra: Record<string, unknown> = {}) =>
    Array.from({ length: n }, (_, i) => ({ "Sr. No.": String(i + 1), Question: `Question ${i + 1}`, ...extra }));

  it("reads question, order and group", () => {
    const parsed = parseSetBRows([{ "Sr. No.": "2", Question: "Second", Group: "2" }, { "Sr. No.": "1", Question: "First", Group: "1" }, ...rows(8).map((r, i) => ({ ...r, "Sr. No.": String(i + 3) }))]);
    expect(parsed[0]).toEqual({ order: 1, text: "First", group: 1 });
    expect(parsed[1]).toEqual({ order: 2, text: "Second", group: 2 });
    expect(parsed).toHaveLength(10);
  });

  it("accepts a file with only a Question column", () => {
    const parsed = parseSetBRows(Array.from({ length: 10 }, (_, i) => ({ Question: `Q${i}` })));
    expect(parsed.map((p) => p.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(parsed.every((p) => p.group === null)).toBe(true);
  });

  it("refuses fewer than ten questions, an empty file and too many", () => {
    expect(() => parseSetBRows(rows(9))).toThrow(/at least 10/);
    expect(() => parseSetBRows([])).toThrow(/empty/);
    expect(() => parseSetBRows(rows(301))).toThrow(/limited to 300/);
  });

  it("names the row of a blank question or a bad group", () => {
    expect(() => parseSetBRows([...rows(10), { "Sr. No.": "11", Question: "" }])).toThrow(/Row 12 has no question/);
    expect(() => parseSetBRows([...rows(10), { Question: "x", Group: "3" }])).toThrow(/Row 12: Group must be 1 or 2/);
  });

  it("keeps multi-line questions as they were typed", () => {
    const text = "Statement 1: a\nStatement 2: b\nWhich is correct?";
    expect(parseSetBRows([{ Question: text }, ...rows(9)]).find((p) => p.text === text)).toBeTruthy();
  });
});
