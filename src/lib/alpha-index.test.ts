import { describe, expect, it } from "vitest";
import { countByLetter, firstLetter, parseLetter } from "./alpha-index";

describe("alpha index", () => {
  it("files a name under its first letter, upper-cased and ignoring leading spaces", () => {
    expect(firstLetter("Arunkumar")).toBe("A");
    expect(firstLetter("  ganesh koli")).toBe("G");
  });
  it("files numbers and symbols under #", () => {
    expect(firstLetter("220901034")).toBe("#");
    expect(firstLetter("(test)")).toBe("#");
    expect(firstLetter("")).toBe("#");
  });
  it("accepts only a letter or # from the address", () => {
    expect(parseLetter("g")).toBe("G");
    expect(parseLetter("#")).toBe("#");
    expect(parseLetter("GH")).toBe("");
    expect(parseLetter("1")).toBe("");
    expect(parseLetter(undefined)).toBe("");
  });
  it("counts names per letter", () => {
    const counts = countByLetter(["Anil", "amit", "Bina", "7up"]);
    expect(counts.get("A")).toBe(2);
    expect(counts.get("B")).toBe(1);
    expect(counts.get("#")).toBe(1);
    expect(counts.get("C")).toBeUndefined();
  });
});
