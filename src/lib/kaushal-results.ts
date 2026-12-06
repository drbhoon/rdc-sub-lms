import "server-only";
import type { KaushalAttempt } from "@prisma/client";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { db } from "@/lib/db";
import type { SetBAnswer, SetBEvaluation } from "@/lib/kaushal-ai";
import { viewOf, type SetAMarked } from "@/lib/kaushal-attempts";
import { createKaushalReportPdf } from "@/lib/kaushal-report-pdf";
import { KAUSHAL_NAME, SET_A, SET_B, VERDICT_LABEL, isKaushalType, type KaushalType } from "@/lib/kaushal-rules";
import { workbookResponse, autoFit, styleHeader } from "@/lib/excel-response";

export type ResultFilters = { type: KaushalType; from?: string | null; to?: string | null; q?: string | null };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Read the filters off a request's query string; null when the certification is missing or unknown. */
export function filtersFrom(params: URLSearchParams): ResultFilters | null {
  const type = params.get("type") ?? "";
  if (!isKaushalType(type)) return null;
  const day = (name: string) => (DAY.test(params.get(name) ?? "") ? params.get(name) : null);
  return { type, from: day("from"), to: day("to"), q: params.get("q") };
}

/** The IST calendar day of a moment, as YYYY-MM-DD. */
const istDay = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);

/** One certification's attempts, newest first, narrowed the way the HR screen narrows them. */
export async function loadKaushalResults(filters: ResultFilters): Promise<KaushalAttempt[]> {
  const rows = await db.kaushalAttempt.findMany({ where: { type: filters.type }, orderBy: { startedAt: "desc" }, take: 5000 });
  const needle = (filters.q ?? "").trim().toLowerCase();
  return rows.filter((row) => {
    const day = istDay(row.submittedAt ?? row.startedAt);
    if (filters.from && day < filters.from) return false;
    if (filters.to && day > filters.to) return false;
    if (needle && ![row.candidateName, row.employeeCode, row.legacyCode, row.qualification].some((value) => String(value ?? "").toLowerCase().includes(needle))) return false;
    return true;
  });
}

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export function reportInputOf(attempt: KaushalAttempt) {
  return {
    type: attempt.type, candidateName: attempt.candidateName, employeeCode: attempt.employeeCode, qualification: attempt.qualification,
    takenAt: attempt.submittedAt ?? attempt.startedAt, status: attempt.status,
    setAResult: (attempt.setAResult as SetAMarked | null) ?? null,
    evaluation: (attempt.evaluation as SetBEvaluation | null) ?? null,
    evalStatus: attempt.evalStatus,
    answers: asArray<SetBAnswer>(attempt.setBAnswers),
  };
}

export const reportPdf = (attempt: KaushalAttempt) => createKaushalReportPdf(reportInputOf(attempt));

export function reportFileName(attempt: KaushalAttempt) {
  const who = attempt.candidateName.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "_") || "Candidate";
  const name = (KAUSHAL_NAME[attempt.type as KaushalType] ?? "Kaushal").replace(/\s+/g, "_");
  return `${name}_${who}_${(attempt.employeeCode ?? attempt.legacyCode ?? attempt.id.slice(-6)).replace(/[^A-Za-z0-9_-]/g, "")}.pdf`;
}

const rangeLabel = (filters: ResultFilters) => [filters.from, filters.to].filter(Boolean).join("_to_") || "all";

/** The Excel summary: one row per finished attempt. */
export async function resultsWorkbook(filters: ResultFilters) {
  const rows = (await loadKaushalResults(filters)).filter((row) => row.status === "SUBMITTED");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Results");
  sheet.addRow(["Assessment", "Employee code", "Name", "Qualification", "Taken on", "Set A marks", "Set A %", `Set A (pass ${SET_A.passPercent}%)`, "Set B marks", "Set B %", `Set B (pass ${SET_B.passPercent}%)`, "Final % (40/60)", "Result"]);
  styleHeader(sheet.getRow(1));
  for (const row of rows) {
    const v = viewOf(row);
    sheet.addRow([
      KAUSHAL_NAME[row.type as KaushalType] ?? row.type, row.employeeCode ?? row.legacyCode ?? "", row.candidateName, row.qualification ?? "", v.takenAt,
      v.setA ? `${v.setA.score}/${v.setA.total}` : "", v.setA?.percent ?? "", v.setA ? (v.setA.pass ? "Passed" : "Not passed") : "",
      v.setB ? `${v.setB.points}/${v.setB.max}` : "", v.setB?.percent ?? "", v.setB ? (v.setB.pass ? "Passed" : "Not passed") : "",
      v.final ?? "", VERDICT_LABEL[v.verdict],
    ]);
  }
  autoFit(sheet);
  return workbookResponse(workbook, `${KAUSHAL_NAME[filters.type].replace(/\s+/g, "_")}_${rangeLabel(filters)}.xlsx`);
}

/** Every finished attempt's PDF in one ZIP, or null when there are none. */
export async function resultsZip(filters: ResultFilters): Promise<Response | null> {
  const rows = (await loadKaushalResults(filters)).filter((row) => row.status === "SUBMITTED");
  if (!rows.length) return null;
  const zip = new JSZip();
  const used = new Set<string>();
  for (const row of rows) {
    let name = reportFileName(row);
    if (used.has(name)) name = name.replace(/\.pdf$/, `_${row.id.slice(-4)}.pdf`);
    used.add(name);
    zip.file(name, await reportPdf(row));
  }
  const body = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${KAUSHAL_NAME[filters.type].replace(/\s+/g, "_")}_reports_${rangeLabel(filters)}.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}
