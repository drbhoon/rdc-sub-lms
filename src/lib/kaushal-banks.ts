import "server-only";
import ExcelJS from "exceljs";
import { db } from "@/lib/db";
import { autoFit, styleHeader, workbookResponse } from "@/lib/excel-response";
import { KAUSHAL_NAME, type KaushalType } from "@/lib/kaushal-rules";
import { builtInSetB } from "@/lib/kaushal-set-b";

export type SetBRow = { srNo: number; text: string; group: number | null };

/** The Set B questions in force for a certification: HR's uploaded bank, or the built-in list until one is uploaded. */
export async function loadSetB(type: KaushalType): Promise<{ source: "uploaded" | "built-in"; rows: SetBRow[] }> {
  const uploaded = await db.kaushalSetBQuestion.findMany({ where: { type }, orderBy: { srNo: "asc" } });
  if (uploaded.length) return { source: "uploaded", rows: uploaded.map((q) => ({ srNo: q.srNo, text: q.question, group: q.group })) };
  return { source: "built-in", rows: builtInSetB(type).map((q, index) => ({ srNo: index + 1, text: q.text, group: q.group ?? null })) };
}

/** How many Set B questions each certification has in force, and where they come from. */
export async function setBSummary(): Promise<Record<KaushalType, { count: number; source: "uploaded" | "built-in" }>> {
  const counts = await db.kaushalSetBQuestion.groupBy({ by: ["type"], _count: { _all: true } });
  const uploaded = new Map(counts.map((row) => [row.type, row._count._all]));
  const summary = {} as Record<KaushalType, { count: number; source: "uploaded" | "built-in" }>;
  for (const type of ["kaushal_mm", "kaushal_batching", "kaushal_tech"] as const) {
    const n = uploaded.get(type) ?? 0;
    summary[type] = n ? { count: n, source: "uploaded" } : { count: builtInSetB(type).length, source: "built-in" };
  }
  return summary;
}

/**
 * A bank as an Excel file in the same columns the upload reads, so HR can download it, edit it and upload it back.
 * Set B comes out as it is in force now (uploaded or built-in), which is also the template for a first upload.
 */
export async function bankWorkbook(type: KaushalType, set: "A" | "B") {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(`Set ${set}`);
  if (set === "A") {
    sheet.addRow(["Sr. No.", "Question", "Option A", "Option B", "Option C", "Option D", "Answer Option", "Time Seconds"]);
    const rows = await db.kaushalQuestion.findMany({ where: { type }, orderBy: { srNo: "asc" } });
    for (const q of rows) sheet.addRow([q.srNo, q.question, q.optionA, q.optionB, q.optionC, q.optionD, q.correctOption, q.timeSeconds]);
  } else {
    sheet.addRow(["Sr. No.", "Question", "Group"]);
    for (const q of (await loadSetB(type)).rows) sheet.addRow([q.srNo, q.text, q.group ?? ""]);
  }
  styleHeader(sheet.getRow(1));
  autoFit(sheet);
  sheet.getColumn(2).width = 90;
  sheet.getColumn(2).alignment = { wrapText: true, vertical: "top" };
  return workbookResponse(workbook, `${KAUSHAL_NAME[type].replace(/\s+/g, "_")}_Set_${set}_questions.xlsx`);
}
