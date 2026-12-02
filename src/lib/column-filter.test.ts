import { describe, expect, it } from "vitest";
import { cellText, columnKind, compareCells, dateValue, distinctValues, rowPasses } from "./column-filter";

describe("cellText", () => {
  it("puts a name and its code on one line", () => {
    expect(cellText("AKHIL M\n2087850")).toBe("AKHIL M · 2087850");
    expect(cellText("  a   b ")).toBe("a b");
  });
});

describe("dateValue", () => {
  it("reads the dates the reports print", () => {
    expect(dateValue("18 Sept 2026")).toBe(Date.UTC(2026, 8, 18));
    expect(dateValue("08 Oct 2026")).toBe(Date.UTC(2026, 9, 8));
    expect(dateValue("01 Dec 2026, 3:15 pm IST")).toBe(Date.UTC(2026, 11, 1, 15, 15));
    expect(dateValue("12 Dec 2026, 12:05 am")).toBe(Date.UTC(2026, 11, 12, 0, 5));
  });
  it("leaves other text alone", () => {
    expect(dateValue("Class Room 01")).toBeNull();
    expect(dateValue("2087850")).toBeNull();
    expect(dateValue("5 Foo 2026")).toBeNull();
  });
});

describe("columnKind and compareCells", () => {
  it("sorts numbers as numbers, not text", () => {
    expect(columnKind(["9", "10", "100%"])).toBe("number");
    expect(["9", "100", "10"].sort((a, b) => compareCells(a, b, "number", 1))).toEqual(["9", "10", "100"]);
  });
  it("sorts dates in time order, not alphabetical", () => {
    const values = ["08 Oct 2026", "18 Sept 2026", "01 Dec 2026"];
    expect(columnKind(values)).toBe("date");
    expect([...values].sort((a, b) => compareCells(a, b, "date", 1))).toEqual(["18 Sept 2026", "08 Oct 2026", "01 Dec 2026"]);
  });
  it("treats codes, names and mixed text as text", () => {
    expect(columnKind(["Class Room 01", "Class Room 2"])).toBe("text");
    expect(columnKind(["2087850 · Ravi"])).toBe("text");
    expect(columnKind([])).toBe("text");
  });
  it("puts blanks last whichever way it sorts", () => {
    expect(compareCells("", "a", "text", 1)).toBe(1);
    expect(compareCells("", "a", "text", -1)).toBe(1);
    expect(compareCells("a", "", "text", -1)).toBe(-1);
  });
  it("sorts text naturally and without caring about case", () => {
    expect(["Room 10", "room 2", "Room 1"].sort((a, b) => compareCells(a, b, "text", 1))).toEqual(["Room 1", "room 2", "Room 10"]);
    expect(compareCells("b", "a", "text", -1)).toBeLessThan(0);
  });
});

describe("distinctValues", () => {
  it("lists each value once, in order, with blanks last", () => {
    expect(distinctValues(["b", "", "a", "b"], "text")).toEqual(["a", "b", ""]);
    expect(distinctValues(["10", "9", "9"], "number")).toEqual(["9", "10"]);
  });
});

describe("rowPasses", () => {
  const filters = new Map<number, Set<string>>([[0, new Set(["Passed"])], [2, new Set(["A", ""])]]);
  it("needs every filtered column to be allowed", () => {
    expect(rowPasses(["Passed", "x", "A"], filters)).toBe(true);
    expect(rowPasses(["Passed", "x", ""], filters)).toBe(true);
    expect(rowPasses(["Failed", "x", "A"], filters)).toBe(false);
    expect(rowPasses(["Passed", "x", "B"], filters)).toBe(false);
  });
  it("passes everything when nothing is filtered", () => {
    expect(rowPasses(["anything"], new Map())).toBe(true);
  });
});
