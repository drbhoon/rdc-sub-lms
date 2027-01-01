import { describe, expect, it } from "vitest";
import { isKaushalIndexWorkbook, readKaushalIndex, vivaColour, type IndexSheet } from "./kaushal-index-import";

// The shape of HR's "Main" sheet: a merged group heading row over a column heading row.
const header = [
  ["Plant Wise Learners", "Plant Wise Learners", "Course Score ", "Course Score ", "Course Score ", "Viva Score", "Viva Score", "Viva Score", "Viva Rating "],
  ["Employee Code", "Employee Name", "Batching", "Material", "Technical", "Batching", "Material", "Technical", "Batching"],
];
const sheet = (name: string, visible: boolean, rows: string[][]): IndexSheet => ({ name, visible, rows: [...header, ...rows] });

describe("viva score to colour", () => {
  it("23 Green, 19 to 22 Yellow, below Red, Failed Red, the rest not taken", () => {
    expect(vivaColour("23")).toBe("GREEN");
    expect(vivaColour("30")).toBe("GREEN");
    expect(vivaColour("22.9")).toBe("YELLOW");
    expect(vivaColour("19")).toBe("YELLOW");
    expect(vivaColour("18")).toBe("RED");
    expect(vivaColour("0")).toBe("RED");
    expect(vivaColour("Failed")).toBe("RED");
    for (const text of ["", "Pending", "Not Joined", "Reappear", "NA"]) expect(vivaColour(text)).toBeNull();
  });
});

describe("reading the workbook", () => {
  it("reads the Viva Score columns, not the Course Score ones", () => {
    const read = readKaushalIndex([sheet("Main", true, [["D00117", "A", "27", "29", "28", "23", "19", "", "5"]])]);
    expect(read.people).toEqual([{ code: "D00117", colours: { batching: "GREEN", materials: "YELLOW" } }]);
    expect(read.sheetsRead).toEqual(["Main"]);
  });

  it("only visible sheets load; hidden ones are named", () => {
    const read = readKaushalIndex([
      sheet("Original Main", false, [["TE00979", "B", "", "", "", "Failed", "Failed", ""]]),
      sheet("Main", true, [["G00112", "C", "", "", "", "25", "24", "23"]]),
    ]);
    expect(read.people.map((person) => person.code)).toEqual(["G00112"]);
    expect(read.hiddenSkipped).toEqual(["Original Main"]);
  });

  it("a person on two visible sheets keeps the better colour and is reported", () => {
    const read = readKaushalIndex([
      sheet("Main", true, [["A1", "", "", "", "", "18", "", ""]]),
      sheet("Trainees", true, [["a1", "", "", "", "", "24", "", ""]]),
    ]);
    expect(read.people).toEqual([{ code: "A1", colours: { batching: "GREEN" } }]);
    expect(read.conflicts).toEqual(["A1"]);
  });

  it("people with no viva are listed with no colours", () => {
    const read = readKaushalIndex([sheet("Main", true, [["T00051", "", "26", "", "28", "", "", ""]])]);
    expect(read.people).toEqual([{ code: "T00051", colours: {} }]);
  });

  it("tells the workbook from the plain status template", () => {
    expect(isKaushalIndexWorkbook([sheet("Main", true, [])])).toBe(true);
    expect(isKaushalIndexWorkbook([{ name: "Status", visible: true, rows: [["Employee Code", "Batching", "Materials", "Technical"], ["A1", "GREEN", "", ""]] }])).toBe(false);
  });
});
