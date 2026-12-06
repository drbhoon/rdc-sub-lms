import "server-only";
import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { Prisma, type ReportAssignment, type ReportCycle } from "@prisma/client";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { fetchMasterByCodes, type MasterEmployee } from "@/lib/master";
import { MAX_FILE_BYTES, RATING_LABEL, TRACK_NAME, acceptedMime, canUpload, flagSummary, isTrack, uploadDeadline, type ReportFlag } from "@/lib/trainee-report-rules";

export const newToken = () => crypto.randomBytes(24).toString("base64url");

/** The columns the HR screen and the supervisor page read: never the file itself, the extracted text or the full evaluation. */
export const ASSIGNMENT_SELECT = {
  id: true, cycleId: true, traineeCode: true, traineeName: true, traineeEmail: true, traineeLocation: true, traineeDesignation: true,
  supervisorCode: true, supervisorName: true, supervisorEmail: true, hrSpocCode: true, hrSpocName: true, hrSpocEmail: true,
  reopenUntil: true, invitedAt: true, inviteError: true, fileName: true, fileMime: true, fileSize: true, submittedAt: true, submittedBy: true,
  textSource: true, evalStatus: true, evalError: true, evaluatedAt: true, aiPercent: true, aiPoints: true, flags: true,
  supervisorRating: true, supervisorComments: true, reviewedAt: true, resultsSentAt: true, resultsError: true,
} satisfies Prisma.ReportAssignmentSelect;

export type ListedCycle = ReportCycle & { total: number; submitted: number; evaluated: number; rated: number; flagged: number; resultsSent: number };

export async function listCycles(track: string | null): Promise<ListedCycle[]> {
  const cycles = await db.reportCycle.findMany({
    where: track && isTrack(track) ? { track } : {},
    orderBy: { createdAt: "desc" },
    include: { assignments: { select: { submittedAt: true, evalStatus: true, supervisorRating: true, flags: true, resultsSentAt: true } } },
  });
  return cycles.map(({ assignments, ...cycle }) => ({
    ...cycle,
    total: assignments.length,
    submitted: assignments.filter((a) => a.submittedAt).length,
    evaluated: assignments.filter((a) => a.evalStatus === "done").length,
    rated: assignments.filter((a) => a.supervisorRating).length,
    flagged: assignments.filter((a) => Array.isArray(a.flags) && a.flags.length > 0).length,
    resultsSent: assignments.filter((a) => a.resultsSentAt).length,
  }));
}

/** What the HR console shows of a flag: no internal ids beyond what it links with. */
export const flagsOf = (value: unknown): ReportFlag[] => (Array.isArray(value) ? (value as ReportFlag[]) : []);

export async function cycleView(id: string) {
  const cycle = await db.reportCycle.findUnique({ where: { id } });
  if (!cycle) return null;
  const [assignments, supervisors] = await Promise.all([
    db.reportAssignment.findMany({ where: { cycleId: id }, select: ASSIGNMENT_SELECT, orderBy: { traineeName: "asc" } }),
    db.reportSupervisor.findMany({
      where: { cycleId: id }, orderBy: { supervisorName: "asc" },
      select: { id: true, supervisorCode: true, supervisorName: true, supervisorEmail: true, notifiedAt: true, notifyError: true, remindedAt: true },
    }),
  ]);
  const remindedBy = new Map(supervisors.map((s) => [s.supervisorCode, s.remindedAt]));
  const now = new Date();
  return {
    cycle,
    supervisors,
    assignments: assignments.map((a) => ({
      ...a,
      flags: flagsOf(a.flags),
      supervisorRemindedAt: remindedBy.get(a.supervisorCode) ?? null,
      uploadDeadline: uploadDeadline(a, cycle),
      canUpload: canUpload(a, cycle, now),
    })),
  };
}

// ── Building a cycle: people come from the master by CODE only ─────────────────────────────────────────────────────────

export type TraineeEntry = { code?: string; supervisor_code?: string; hr_spoc_code?: string };
type Resolved = { e: MasterEmployee; s: MasterEmployee; h: MasterEmployee };

/** Looks every person up in the master. Returns { rows } or { error } naming who is wrong, so a typo can never send a link to the wrong address. */
export async function resolvePeople(trainees: unknown): Promise<{ rows: Resolved[] } | { error: string }> {
  if (!Array.isArray(trainees) || !trainees.length) return { error: "Select at least one trainee." };
  const list = trainees as TraineeEntry[];
  const seen = new Set<string>();
  for (const t of list) {
    if (!t?.code) return { error: "A trainee has no employee code." };
    if (seen.has(t.code)) return { error: `${t.code} is selected twice.` };
    seen.add(t.code);
    if (!t.supervisor_code) return { error: `Assign a supervisor to every trainee (missing for ${t.code}).` };
    if (t.supervisor_code === t.code) return { error: `${t.code} cannot supervise themselves.` };
    if (!t.hr_spoc_code) return { error: `Assign an HR SPOC to every trainee (missing for ${t.code}).` };
    if (t.hr_spoc_code === t.code) return { error: `${t.code} cannot be their own HR SPOC.` };
  }
  const people = await fetchMasterByCodes(list.flatMap((t) => [t.code!, t.supervisor_code!, t.hr_spoc_code!]));
  const problems: string[] = [];
  const rows: Resolved[] = [];
  for (const t of list) {
    const e = people.get(t.code!);
    const s = people.get(t.supervisor_code!);
    const h = people.get(t.hr_spoc_code!);
    if (!e) { problems.push(`${t.code} is not in the employee master`); continue; }
    if (!s) { problems.push(`supervisor ${t.supervisor_code} is not in the employee master`); continue; }
    if (!h) { problems.push(`HR SPOC ${t.hr_spoc_code} is not in the employee master`); continue; }
    if (!e.official_email_id) problems.push(`${e.employee_name} (${e.employee_code}) has no e-mail in the master`);
    if (!s.official_email_id) problems.push(`supervisor ${s.employee_name} (${s.employee_code}) has no e-mail in the master`);
    rows.push({ e, s, h });
  }
  if (problems.length) return { error: `Cannot send: ${[...new Set(problems)].join("; ")}.` };
  return { rows };
}

const lower = (value: string | null | undefined) => (value ? value.toLowerCase() : null);

export async function insertPeople(tx: Prisma.TransactionClient, cycleId: string, rows: Resolved[]) {
  for (const { e, s, h } of rows) {
    await tx.reportAssignment.create({
      data: {
        cycleId, token: newToken(),
        traineeCode: e.employee_code, traineeName: e.employee_name, traineeEmail: lower(e.official_email_id)!,
        traineeLocation: e.location || null, traineeDesignation: e.designation || null, personId: e.person_id ? String(e.person_id) : null,
        supervisorCode: s.employee_code, supervisorName: s.employee_name, supervisorEmail: lower(s.official_email_id)!,
        hrSpocCode: h.employee_code, hrSpocName: h.employee_name, hrSpocEmail: lower(h.official_email_id),
      },
    });
    await tx.reportSupervisor.upsert({
      where: { cycleId_supervisorCode: { cycleId, supervisorCode: s.employee_code } },
      create: { cycleId, supervisorCode: s.employee_code, supervisorName: s.employee_name, supervisorEmail: lower(s.official_email_id)!, token: newToken() },
      update: {},
    });
  }
}

// ── Uploads ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Reads and checks an uploaded form; returns the file or what to tell the person. */
export async function readUpload(request: Request): Promise<{ file: { name: string; mime: string; data: Buffer } } | { error: string }> {
  let form: FormData;
  try { form = await request.formData(); } catch { return { error: "The upload could not be read. Please try again." }; }
  const entry = form.get("file");
  if (!(entry instanceof File)) return { error: "Please choose a file." };
  const name = entry.name.slice(0, 200);
  const mime = acceptedMime(name, entry.type);
  if (!name || !mime) return { error: "Please upload a PDF, Word (.docx), text file or a photo (PNG/JPG)." };
  if (!entry.size) return { error: "The file is empty." };
  if (entry.size > MAX_FILE_BYTES) return { error: "The file is larger than 15 MB. Please reduce it and try again." };
  return { file: { name, mime, data: Buffer.from(await entry.arrayBuffer()) } };
}

/** Stores an upload and clears whatever was worked out from the previous one. */
export async function storeUpload(a: Pick<ReportAssignment, "id">, file: { name: string; mime: string; data: Buffer }, by: string) {
  await db.reportAssignment.update({
    where: { id: a.id },
    data: {
      fileName: file.name, fileMime: file.mime, fileSize: file.data.length, fileData: new Uint8Array(file.data),
      submittedAt: new Date(), submittedBy: by,
      reportText: null, textSource: null,
      evalStatus: "pending", evalError: null, evaluatedAt: null, aiResult: Prisma.DbNull, aiPercent: null, aiPoints: null,
    },
  });
}

export const jsonError = (error: string, status: number) => Response.json({ error }, { status });

export function fileResponse(a: { fileData: Uint8Array | null; fileMime: string | null; fileName: string | null }) {
  if (!a.fileData) return jsonError("Nothing uploaded.", 404);
  return new Response(new Uint8Array(a.fileData), {
    headers: { "content-type": a.fileMime || "application/octet-stream", "content-disposition": `attachment; filename="${encodeURIComponent(a.fileName || "report")}"` },
  });
}

export const safeName = (value: string) => value.replace(/[^A-Za-z0-9_-]+/g, "_");

export function pdfResponse(pdf: Uint8Array, name: string) {
  return new Response(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${safeName(name)}.pdf"` } });
}

// ── Excel ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function summaryWorkbook(cycleId: string) {
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId } });
  if (!cycle) return null;
  const rows = await db.reportAssignment.findMany({ where: { cycleId }, select: ASSIGNMENT_SELECT, orderBy: { traineeName: "asc" } });
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Summary");
  sheet.columns = [
    ["Report month", 14], ["Date", 14], ["Trainee Emp Code", 16], ["Name", 26], ["Plant location", 22], ["Supervisor name", 26], ["HR SPOC", 24],
    ["AI score (%)", 12], ["AI points (/30)", 14], ["AI flags", 60], ["Supervisor score (/5)", 12], ["Supervisor rating", 14], ["Supervisor comments", 50], ["Results e-mailed", 16],
  ].map(([header, width]) => ({ header: header as string, width: width as number }));
  sheet.getRow(1).font = { bold: true };
  for (const a of rows) {
    sheet.addRow([
      cycle.periodLabel, a.submittedAt ? formatIstDate(a.submittedAt) : "Not submitted", a.traineeCode, a.traineeName, a.traineeLocation ?? "",
      a.supervisorName, a.hrSpocName ?? "", a.aiPercent ?? "", a.aiPoints ?? "", flagSummary(flagsOf(a.flags)),
      a.supervisorRating ?? "", a.supervisorRating ? RATING_LABEL[a.supervisorRating] : "", a.supervisorComments ?? "", a.resultsSentAt ? formatIstDate(a.resultsSentAt) : "",
    ]);
  }
  const track = isTrack(cycle.track) ? TRACK_NAME[cycle.track] : cycle.track;
  const buffer = await workbook.xlsx.writeBuffer();
  return new Response(buffer as ArrayBuffer, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${safeName(`${track}_Trainee_Reports_${cycle.periodLabel}`)}.xlsx"`,
    },
  });
}
