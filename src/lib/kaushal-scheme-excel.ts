import "server-only";
import ExcelJS from "exceljs";
import { autoFit, styleHeader, workbookResponse } from "@/lib/excel-response";
import { CATEGORY_NAME, FUNCTIONS, FUNCTION_NAME, type Colour } from "@/lib/kaushal-scheme";
import { kaushalRoster, plantIndex } from "@/lib/kaushal-standing";

const FILL: Record<Colour, string> = { GREEN: "FF2E9E4F", YELLOW: "FFF2C12E", RED: "FFD64545" };

function paint(cell: ExcelJS.Cell, colour: Colour) {
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: FILL[colour] } };
  cell.font = { bold: true, color: { argb: colour === "YELLOW" ? "FF3B2F00" : "FFFFFFFF" } };
}

export async function membersWorkbook() {
  const { members } = await kaushalRoster();
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Kaushal members");
  sheet.addRow(["Employee Code", "Name", "Category", "Company", "Plant Code", "Location", "Role", "Designation", "Date of Joining",
    ...FUNCTIONS.map((fn) => FUNCTION_NAME[fn]), ...FUNCTIONS.map((fn) => `${FUNCTION_NAME[fn]} %`), "Kaushal Score", "Target", "Target met", "Due", "Course order", "Next course", "In index", "Why in Kaushal"]);
  styleHeader(sheet.getRow(1));
  for (const member of members) {
    const row = sheet.addRow([
      member.code, member.name, CATEGORY_NAME[member.category], member.company, member.plantCode ?? "", member.location ?? "", member.role ?? "", member.designation,
      member.dateOfJoining ?? "",
      ...FUNCTIONS.map((fn) => member.functions[fn].colour), ...FUNCTIONS.map((fn) => member.functions[fn].percent ?? ""),
      member.score, member.target.text, member.target.met ? "Yes" : "No", member.target.due ?? "", member.order.map((fn) => FUNCTION_NAME[fn]).join(", "), member.first ? FUNCTION_NAME[member.first] : "All Green", member.placement.salesTrainee ? "No (Sales)" : "Yes", member.placement.why,
    ]);
    FUNCTIONS.forEach((fn, index) => paint(row.getCell(10 + index), member.functions[fn].colour));
    row.getCell(9).numFmt = "dd-mmm-yyyy";
    row.getCell(19).numFmt = "dd-mmm-yyyy";
  }
  autoFit(sheet);
  return workbookResponse(workbook, "kaushal-members.xlsx");
}

/** The plant-wise Kaushal index, for SARTAJ. */
export async function plantsWorkbook() {
  const { members } = await kaushalRoster();
  const { plants, overall } = plantIndex(members);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Plant Kaushal index");
  sheet.addRow(["Plant", "Plant Code", "People", "Kaushal Index",
    ...FUNCTIONS.flatMap((fn) => [`${FUNCTION_NAME[fn]} Green`, `${FUNCTION_NAME[fn]} Yellow`, `${FUNCTION_NAME[fn]} Red`])]);
  styleHeader(sheet.getRow(1));
  for (const plant of plants) {
    sheet.addRow([plant.plant, plant.plantCode ?? "", plant.people, plant.index, ...FUNCTIONS.flatMap((fn) => [plant.counts[fn].GREEN, plant.counts[fn].YELLOW, plant.counts[fn].RED])]);
  }
  const total = sheet.addRow(["All plants", "", members.length, overall ?? ""]);
  total.font = { bold: true };
  autoFit(sheet);
  return workbookResponse(workbook, "kaushal-plant-index.xlsx");
}

/** The status file template: every current member, with their colour today. */
export async function statusTemplate() {
  const { members } = await kaushalRoster();
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Kaushal status");
  sheet.addRow(["Employee Code", "Name", "Location", "Batching", "Materials", "Technical"]);
  styleHeader(sheet.getRow(1));
  for (const member of members) {
    // Only colours already known are filled in; "not taken" stays blank.
    const value = (fn: (typeof FUNCTIONS)[number]) => (member.functions[fn].source === "NONE" ? "" : member.functions[fn].colour);
    sheet.addRow([member.code, member.name, member.location ?? "", value("batching"), value("materials"), value("technical")]);
  }
  autoFit(sheet);
  return workbookResponse(workbook, "kaushal-status-template.xlsx");
}
